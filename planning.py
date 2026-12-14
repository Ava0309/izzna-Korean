"""Source-backed practice lifecycle, with deterministic priorities and retries."""
import json
from uuid import uuid4, UUID
from fastapi import HTTPException, Request
from context import learning_items, terms, normalized_target


def get_plan(db, pid):
    row = db.execute('SELECT * FROM plans WHERE id=?', (str(pid),)).fetchone()
    if not row:
        raise HTTPException(404, '找不到練習計畫。')
    result = dict(row)
    for key in ('sources', 'result'):
        result[key] = json.loads(result[key])
    return result


def related_support(session, target):
    result = []
    target_terms = terms(target)
    for event in session['events']:
        if event['kind'] not in ('lookup', 'analyze', 'hints', 'check'):
            continue
        data = event['result']
        text = json.dumps(data, ensure_ascii=False)
        # Exact forms or multiple shared Korean/Chinese terms; unrelated help
        # is retained in history but not attributed to this practice target.
        if target in text or len(target_terms & terms(text)) >= 2:
            result.append(event['id'])
        elif event['kind'] == 'check' and any(m['role'] == 'user' and m['text'] == data.get('original') for m in session['messages']):
            result.append(event['id'])
    return result


def install(app, memory, api):
    @app.post('/api/learning/plans')
    def propose():
        with memory.lock, memory.connect() as db:
            active = db.execute("SELECT id FROM plans WHERE status IN ('planned','active') ORDER BY rowid LIMIT 1").fetchone()
            if active:
                return get_plan(db, active['id'])
            candidates = {}
            rows = db.execute('''SELECT a.*, a.rowid AS seq, s.scene FROM actions a
                JOIN sessions s ON s.id=a.session_id WHERE displayed=1
                AND a.id NOT IN (SELECT id FROM quarantine WHERE kind='action') ORDER BY a.rowid''').fetchall()
            # Forms are merged only with a lemma explicitly present in real lookup/analysis evidence.
            aliases = {}
            for row in rows:
                data = json.loads(row['result'])
                entries = data.get('candidates', []) if row['kind'] == 'lookup' else ([data] if row['kind'] == 'analyze' else [])
                for entry in entries:
                    for form in [entry.get('surface', ''), *entry.get('forms', [])]:
                        if form: aliases[normalized_target(form)] = normalized_target(entry['lemma'])
            for row in rows:
                event = {**dict(row), 'result': json.loads(row['result'])}
                for target, category, priority in learning_items(event):
                    target = aliases.get(target, target)
                    item = candidates.setdefault(target, dict(target=target, scene=row['scene'], priority=priority, sources=[], evidence=[]))
                    item['scene'] = row['scene']
                    item['sources'].append(dict(event_id=row['id'], category=category, scene=row['scene']))
                    item['evidence'].append((row['seq'], priority))
                    item['priority'] = max(item['priority'], priority)
            available = []
            for item in candidates.values():
                prior_row = db.execute("SELECT id FROM plans WHERE target=? AND status IN ('completed','skipped') AND id NOT IN (SELECT id FROM quarantine WHERE kind='plan') ORDER BY rowid DESC LIMIT 1", (item['target'],)).fetchone()
                if prior_row:
                    prior = get_plan(db, prior_row['id'])
                    source_ids = [s['event_id'] for s in prior['sources']] + [prior['result'].get('reflection_event_id', '')]
                    cutoff = max((db.execute('SELECT rowid FROM actions WHERE id=?', (aid,)).fetchone()[0] for aid in source_ids if db.execute('SELECT 1 FROM actions WHERE id=?', (aid,)).fetchone()), default=0)
                    newer = [priority for seq, priority in item['evidence'] if seq > cutoff]
                    if prior['status'] == 'skipped' and not newer:
                        continue
                    item['priority'] = max([prior['priority_after'], *newer])
                    item['scene'] = prior['scene']
                available.append(item)
            if not available:
                return {'status': 'insufficient', 'message': '目前沒有待安排的目標。可以先自由聊天，需要時再查詞或看提示。'}
            chosen = sorted(available, key=lambda x: (-x['priority'], x['target']))[0]
            scenes = json.loads(api.SCENARIO_INDEX_PATH.read_text())
            scene = next((x['id'] for x in scenes if x['id'] != chosen['scene']), scenes[0]['id'])
            opening = api.load_scenario(scene)['opening_ko']
            pid = str(uuid4())
            reason = '這是你曾查詢、練習或在回顧中出現的表達。換個話題試試，不必背原句。'
            goal = '聊聊這個情境，自然用到「' + chosen['target'] + '」；卡住時仍可查詞或看提示。'
            db.execute('INSERT INTO plans(id,target,sources,scene,goal,opening,reason,priority_before,priority_after) VALUES (?,?,?,?,?,?,?,?,?)', (pid, chosen['target'], json.dumps(chosen['sources']), scene, goal, opening, reason, chosen['priority'], chosen['priority']))
            return get_plan(db, pid)

    @app.get('/api/learning/plans/{pid}')
    def read(pid: UUID):
        with memory.lock, memory.connect() as db:
            return get_plan(db, pid)

    @app.post('/api/learning/plans/{pid}/skip')
    def skip(pid: UUID):
        with memory.lock, memory.connect() as db:
            plan = get_plan(db, pid)
            if plan['status'] != 'completed':
                db.execute("UPDATE plans SET status='skipped' WHERE id=?", (str(pid),))
            return get_plan(db, pid)

    @app.post('/api/learning/plans/{pid}/start')
    def start(pid: UUID):
        with memory.lock, memory.connect() as db:
            plan = get_plan(db, pid)
            if plan['status'] == 'skipped':
                raise HTTPException(409, '這個練習已略過，請選擇下一個。')
            if plan['session_id']:
                return plan
            sid = str(uuid4())
            db.execute('INSERT INTO sessions(id,scene) VALUES (?,?)', (sid, plan['scene']))
            db.execute('INSERT INTO messages(id,session_id,role,text) VALUES (?,?,?,?)', (sid+':opening', sid, 'assistant', plan['opening']))
            db.execute("UPDATE plans SET session_id=?,status='active' WHERE id=?", (sid, str(pid)))
            return get_plan(db, pid)

    @app.post('/api/learning/plans/{pid}/finish')
    def finish(pid: UUID, request: Request):
        from learning import reflect
        with memory.lock, memory.connect() as db:
            plan = get_plan(db, pid)
            if plan['status'] in ('completed', 'skipped'):
                return plan
            if not plan['session_id']:
                raise HTTPException(409, '請先開始練習。')
            session = memory.detail(db, plan['session_id'])
            snapshot = [m['id'] for m in session['messages'] if not m.get('quarantined')] + [e['id'] for e in session['events'] if e['kind'] != 'review']
            if plan['result'].get('evaluated_snapshot') == snapshot:
                return plan
            session['practice_target'] = plan['target']
            try:
                review = reflect('review', {}, session, request, api)
            except HTTPException:
                db.execute("UPDATE plans SET result=? WHERE id=?", (json.dumps({'outcome':'unconfirmed', 'message':'評估失敗，未變更複習安排。可以重試或先離開。'}), str(pid)))
                return get_plan(db, pid)
            support = related_support(session, plan['target'])
            correct = any(o['kind'] == 'correct_usage' for o in review['observations']) and not any(o['kind'] == 'error' for o in review['observations'])
            errors = any(o['kind'] == 'error' for o in review['observations'])
            outcome = 'assisted' if correct and support else ('independent' if correct else ('needs_practice' if errors else 'unconfirmed'))
            priority = max(0, plan['priority_before']-1) if outcome == 'independent' else plan['priority_before']
            if errors: priority = min(5, priority+1)
            result = dict(outcome=outcome, assistance_event_ids=support, reflection=review, evaluated_snapshot=snapshot, note='單次正確不代表完全掌握。')
            aid = str(uuid4())
            for item in review['observations']:
                item['target'] = plan['target']
            db.execute('INSERT INTO actions(id,session_id,kind,input,result,displayed) VALUES (?,?,?,?,?,1)', (aid, plan['session_id'], 'review', '{}', json.dumps(review)))
            result['reflection_event_id'] = aid
            db.execute('UPDATE plans SET status=?,priority_after=?,result=? WHERE id=?', ('completed' if correct or errors else 'active', priority, json.dumps(result), str(pid)))
            return get_plan(db, pid)
