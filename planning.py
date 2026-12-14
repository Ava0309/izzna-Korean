"""Evidence-based, deterministic practice selection for the local learning loop."""
import json
from uuid import uuid4, UUID
from fastapi import HTTPException, Request


def get_plan(db, pid):
    row = db.execute('SELECT * FROM plans WHERE id=?', (str(pid),)).fetchone()
    if not row:
        raise HTTPException(404, '找不到練習計畫。')
    result = dict(row)
    for key in ('sources', 'result'):
        result[key] = json.loads(result[key])
    return result


def install(app, memory, api):
    @app.post('/api/learning/plans')
    def propose():
        with memory.lock, memory.connect() as db:
            active = db.execute("SELECT id FROM plans WHERE status IN ('planned','active') ORDER BY rowid LIMIT 1").fetchone()
            if active:
                return get_plan(db, active['id'])
            candidates = {}
            for row in db.execute('SELECT a.*, s.scene FROM actions a JOIN sessions s ON s.id=a.session_id WHERE displayed=1 ORDER BY a.rowid'):
                data = json.loads(row['result'])
                items = []
                if row['kind'] == 'lookup':
                    items = [(c['lemma'], 'needs_support', 3) for c in data.get('candidates', [])]
                elif row['kind'] == 'analyze':
                    items = [(data['lemma'], 'exposure', 1)]
                elif row['kind'] == 'hints' and data['hint_type'] in ('vocab', 'grammar'):
                    items = [(x.split('·')[0].split('：')[0].strip(), 'needs_support', 3) for x in data['items']]
                elif row['kind'] == 'review':
                    items = [(o['grammar_zh'], 'observed_error' if o['kind'] == 'error' else 'observed_correct_usage', 5 if o['kind'] == 'error' else 1) for o in data['observations']]
                for target, category, priority in items:
                    if not target.strip():
                        continue
                    item = candidates.setdefault(target, dict(target=target, scene=row['scene'], priority=priority, sources=[]))
                    item['priority'] = max(item['priority'], priority)
                    item['sources'].append(dict(event_id=row['id'], category=category, scene=row['scene']))
            if not candidates:
                return {'status': 'insufficient', 'message': '請先完成一般聊天並使用查詞、解析或提示，累積真實學習紀錄。'}
            for item in candidates.values():
                prior = db.execute('SELECT priority_after FROM plans WHERE target=? AND status="completed" ORDER BY rowid DESC LIMIT 1', (item['target'],)).fetchone()
                if prior:
                    item['priority'] = min(item['priority'], prior['priority_after'])
            chosen = sorted(candidates.values(), key=lambda x: (-x['priority'], x['target']))[0]
            scenes = json.loads(api.SCENARIO_INDEX_PATH.read_text())
            scene = next(x['id'] for x in scenes if x['id'] != chosen['scene'])
            opening = api.load_scenario(scene)['opening_ko']
            pid = str(uuid4())
            reason = '依真實紀錄排序：實際錯誤優先，其次需要輔助，再次為接觸或正確使用；已獨立完成的項目降低優先度。'
            goal = '在新情境自然表達一次與「' + chosen['target'] + '」相關的意思，不必照抄先前句子。'
            db.execute('INSERT INTO plans(id,target,sources,scene,goal,opening,reason,priority_before,priority_after) VALUES (?,?,?,?,?,?,?,?,?)', (pid, chosen['target'], json.dumps(chosen['sources']), scene, goal, opening, reason, chosen['priority'], chosen['priority']))
            return get_plan(db, pid)

    @app.get('/api/learning/plans/{pid}')
    def read(pid: UUID):
        with memory.lock, memory.connect() as db:
            return get_plan(db, pid)

    @app.post('/api/learning/plans/{pid}/start')
    def start(pid: UUID):
        with memory.lock, memory.connect() as db:
            plan = get_plan(db, pid)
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
            if plan['status'] == 'completed':
                return plan
            if not plan['session_id']:
                raise HTTPException(409, '請先開始練習。')
            session = memory.detail(db, plan['session_id'])
            session['practice_target'] = plan['target']
            try:
                review = reflect('review', {}, session, request, api)
            except HTTPException:
                db.execute("UPDATE plans SET result=? WHERE id=?", (json.dumps({'outcome':'unconfirmed', 'message':'評估失敗，未變更優先度，請稍後重試。'}), str(pid)))
                return get_plan(db, pid)
            # Conservative: any displayed assistance or draft check in the practice
            # session prevents claiming independent success.
            support = [e['id'] for e in session['events'] if e['kind'] in ('lookup','analyze','hints','check')]
            correct = any(o['kind'] == 'correct_usage' for o in review['observations']) and not any(o['kind'] == 'error' for o in review['observations'])
            errors = any(o['kind'] == 'error' for o in review['observations'])
            outcome = 'assisted' if correct and support else ('independent' if correct else 'unconfirmed')
            priority = max(0, plan['priority_before']-1) if outcome == 'independent' else plan['priority_before']
            if errors:
                priority = min(5, max(priority, plan['priority_before']+1))
            result = dict(outcome=outcome, assistance_event_ids=support, reflection=review, note='單次正確不代表完全掌握。')
            aid = str(uuid4())
            db.execute('INSERT INTO actions(id,session_id,kind,input,result,displayed) VALUES (?,?,?,?,?,1)', (aid, plan['session_id'], 'review', '{}', json.dumps(review)))
            result['reflection_event_id'] = aid
            db.execute('UPDATE plans SET status=?,priority_after=?,result=? WHERE id=?', ('completed' if correct else 'active', priority, json.dumps(result), str(pid)))
            return get_plan(db, pid)
