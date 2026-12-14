import json
import sqlite3
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from server import create_app
from test_learning import setup, run, detail
from test_server import FakeGroqClient, make_client


def hint(setup, text='쉬다 · 休息'):
    setup[2].chat.completions.reply_text = json.dumps({'items': [text]})
    aid = str(uuid4())
    assert run(setup, 'hints', {'hint_type': 'vocab'}, aid).status_code == 200
    setup[0].post('/api/learning/display/' + aid)
    return aid


def observation(msg, kind='correct_usage', target='쉬다'):
    return dict(message_id=msg['id'], original=msg['text'], kind=kind,
                correction='어제 쉬었어.' if kind == 'error' else '',
                explanation_zh='說明', grammar_zh='쉬다 → 쉬었어', practice_zh='換話題練習', target=target)


def test_context_retrieves_user_facts_across_restart_and_sessions(setup):
    client, sid, fake, path = setup
    run(setup, 'chat', {'text': '지난주 izna 팬사인회에 갔어. 我跟朋友一起去簽售會。'})
    for _ in range(16):
        run(setup, 'chat', {'text': '오늘 잘 쉬었어.'})
    assert run(setup, 'chat', {'text': '그 팬사인회 기억나?'}).status_code == 200
    call = fake.chat.completions.calls[-1]
    old = call['messages'][1]['content']
    assert '팬사인회에 갔어' in old and sid in old
    restarted = create_app(path); restarted.state.groq_client = fake
    client2 = TestClient(restarted)
    sid2 = str(uuid4()); client2.post('/api/learning/sessions', json={'id': sid2, 'scene': 'gym'})
    assert run((client2,sid2,fake,path), 'chat', {'text': '之前說過的簽售會，팬사인회 말이야.'}).status_code == 200
    old = fake.chat.completions.calls[-1]['messages'][1]['content']
    assert '팬사인회에 갔어' in old and 'assistant' not in old
    assert len(fake.chat.completions.calls[-1]['messages']) <= 32


def test_legacy_quarantine_preserves_database_and_excludes_derived_evidence(setup):
    client,sid,fake,path = setup
    run(setup,'chat',{'text':'오늘 쉬었어.'})
    aid = hint(setup)
    plan = client.post('/api/learning/plans').json()
    with sqlite3.connect(path) as db:
        db.execute("UPDATE messages SET text=? WHERE role='assistant' AND id NOT LIKE '%:opening'", ('좋아! We need to follow system prompt rules.',))
    restored = detail(setup)
    assert any(m['quarantined'] for m in restored['messages'])
    assert restored['quarantined_events'] >= 1 and not restored['events']
    assert client.get('/api/learning/plans/'+plan['id']).json()['status'] == 'skipped'
    fake.chat.completions.reply_text = '응, 푹 쉬어.'
    assert run(setup,'chat',{'text':'오늘은 집에 있어.'}).status_code == 200
    assert 'We need' not in json.dumps(fake.chat.completions.calls[-1])
    # New clean events are not quarantined on subsequent requests.
    aid2 = hint(setup, '집 · 家')
    assert any(e['id'] == aid2 for e in detail(setup)['events'])
    fake.chat.completions.reply_text = json.dumps({'observations': []})
    assert run(setup, 'review').status_code == 200
    assert 'We need' not in json.dumps(fake.chat.completions.calls[-1])
    with sqlite3.connect(path) as db:
        assert db.execute('SELECT COUNT(*) FROM messages WHERE text LIKE ?', ('%We need%',)).fetchone()[0] == 1
        assert db.execute('SELECT 1 FROM actions WHERE id=?',(aid,)).fetchone()


def test_leak_retries_once_and_does_not_persist_failed_attempt(setup, monkeypatch):
    monkeypatch.setenv('GROQ_MODEL','openai/gpt-oss-120b')
    fake = setup[2].chat.completions
    fake.reply_text = '<think>reasoning</think> 좋아!'
    assert run(setup,'chat',{'text':'안녕'}).status_code == 502
    assert len(fake.calls) == 2 and len(detail(setup)['messages']) == 1
    calls = []
    def create(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content='<analysis>oops</analysis>' if len(calls)==1 else 'DSLR로 찍었어? 좋아!'), finish_reason='stop')])
    fake.create = create
    assert run(setup,'chat',{'text':'DSLR로 찍었어.'}).status_code == 200
    assert len(calls) == 2 and len(detail(setup)['messages']) == 3
    assert all('response_format' not in call for call in calls)


@pytest.mark.parametrize('text', ['응', 'DSLR로 찍었어. USB도 샀어!', '오늘 운동했어. 今天很累！', '가'*500])
def test_chat_input_variations(setup,text):
    assert run(setup,'chat',{'text':text}).status_code == 200


def test_unresolved_markers_rejected_without_call(setup):
    assert run(setup,'chat',{'text':'오늘 [休息]'}).status_code == 422
    assert not setup[2].chat.completions.calls


def test_full_intent_is_data_and_models_are_independent(setup,monkeypatch):
    monkeypatch.setenv('GROQ_CHAT_MODEL','chat-test')
    monkeypatch.setenv('GROQ_TEACHING_MODEL','teaching-test')
    run(setup,'chat',{'text':'안녕'})
    assert setup[2].chat.completions.calls[-1]['model'] == 'chat-test'
    intent='我不是不想去，只是明天可能要加班，所以還不能確定。'
    setup[2].chat.completions.reply_text=json.dumps({'status':'unknown','candidates':[],'note_zh':'需要釐清'})
    assert run(setup,'lookup',{'query':intent}).status_code == 200
    call=setup[2].chat.completions.calls[-1]
    assert call['model']=='teaching-test' and 'reasoning_effort' not in call
    assert intent in call['messages'][-1]['content'] and intent not in call['messages'][0]['content']
    assert '不可只擷取第一個詞' in call['messages'][0]['content']


def test_compact_reflection_evidence_and_invalid_alias(setup):
    run(setup,'chat',{'text':'오늘 쉬었어.'})
    msg=detail(setup)['messages'][1]
    result=observation(msg); result.pop('message_id');result.pop('original');result['evidence']='S2'
    setup[2].chat.completions.reply_text=json.dumps({'observations':[result]})
    response=run(setup,'review')
    assert response.status_code == 200
    assert response.json()['observations'][0]['message_id']==msg['id']
    assert response.json()['observations'][0]['original']==msg['text']
    result['evidence']='S999'
    setup[2].chat.completions.reply_text=json.dumps({'observations':[result]})
    assert run(setup,'review').status_code==502
    assert detail(setup)['counts']['review']==1


def test_invalid_json_shape_returns_502(setup):
    for kind,payload in [('hints',{'hint_type':'vocab'}),('lookup',{'query':'休息'})]:
        setup[2].chat.completions.reply_text='[]'
        assert run(setup,kind,payload).status_code==502
    assert not detail(setup)['events']


def test_plan_lifecycle_skip_retry_next_and_unrelated_help(setup):
    client,sid,fake,path=setup
    hint(setup)
    plan=client.post('/api/learning/plans').json()
    started=client.post('/api/learning/plans/'+plan['id']+'/start').json()
    practice=(client,started['session_id'],fake,path)
    hint(practice,'커피 · 咖啡')
    fake.chat.completions.reply_text='응, 푹 쉬어.'
    run(practice,'chat',{'text':'오늘 좀 쉬었어.'})
    msg=detail(practice)['messages'][1]
    fake.chat.completions.error=TimeoutError()
    failed=client.post('/api/learning/plans/'+plan['id']+'/finish').json()
    assert failed['status']=='active' and failed['priority_after']==3
    fake.chat.completions.error=None
    fake.chat.completions.reply_text=json.dumps({'observations':[observation(msg)]})
    finished=client.post('/api/learning/plans/'+plan['id']+'/finish').json()
    assert finished['result']['outcome']=='independent' and finished['priority_after']==2
    count=len(fake.chat.completions.calls)
    assert client.post('/api/learning/plans/'+plan['id']+'/finish').json()==finished
    assert len(fake.chat.completions.calls)==count
    next_plan=client.post('/api/learning/plans').json()
    assert next_plan['id']!=plan['id']
    client.post('/api/learning/plans/'+next_plan['id']+'/skip')
    assert client.post('/api/learning/plans/'+next_plan['id']+'/start').status_code==409
    another=client.post('/api/learning/plans').json()
    assert another.get('id') != next_plan['id']


def test_new_error_overrides_old_success_priority(setup):
    client,sid,fake,path=setup
    hint(setup)
    plan=client.post('/api/learning/plans').json()
    started=client.post('/api/learning/plans/'+plan['id']+'/start').json()
    practice=(client,started['session_id'],fake,path)
    fake.chat.completions.reply_text='좋아!'
    run(practice,'chat',{'text':'오늘 쉬었어.'})
    msg=detail(practice)['messages'][1]
    fake.chat.completions.reply_text=json.dumps({'observations':[observation(msg)]})
    client.post('/api/learning/plans/'+plan['id']+'/finish')
    fake.chat.completions.reply_text='좋아!'
    run(setup,'chat',{'text':'어제 쉬어요.'})
    msg=detail(setup)['messages'][-2]
    fake.chat.completions.reply_text=json.dumps({'observations':[observation(msg,'error')]})
    assert run(setup,'review').status_code==200
    next_plan=client.post('/api/learning/plans').json()
    assert next_plan['target']=='쉬다' and next_plan['priority_before']==5


def test_empty_plan_review_is_idempotent_until_more_evidence(setup):
    client,sid,fake,path=setup
    hint(setup)
    plan=client.post('/api/learning/plans').json()
    client.post('/api/learning/plans/'+plan['id']+'/start')
    first=client.post('/api/learning/plans/'+plan['id']+'/finish').json()
    second=client.post('/api/learning/plans/'+plan['id']+'/finish').json()
    assert first==second and first['status']=='active'


def test_pre_p6_database_migrates_without_losing_rows(tmp_path, monkeypatch):
    monkeypatch.setenv('GROQ_API_KEY','test');monkeypatch.setenv('GROQ_MODEL','test-model')
    path=tmp_path/'old.sqlite3';sid=str(uuid4())
    with sqlite3.connect(path) as db:
        db.executescript('''
        CREATE TABLE sessions(id TEXT PRIMARY KEY,scene TEXT,created_at TEXT);
        CREATE TABLE messages(id TEXT PRIMARY KEY,session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,role TEXT,text TEXT,created_at TEXT);
        CREATE TABLE actions(id TEXT PRIMARY KEY,session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,kind TEXT,input TEXT,result TEXT,displayed INTEGER,created_at TEXT);
        CREATE TABLE plans(id TEXT PRIMARY KEY,target TEXT,sources TEXT,scene TEXT,goal TEXT,opening TEXT,reason TEXT,status TEXT,session_id TEXT UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,priority_before INTEGER,priority_after INTEGER,result TEXT);
        ''')
        db.execute('INSERT INTO sessions VALUES (?,?,?)',(sid,'gym','2026-12-01T00:00:00Z'))
        db.execute('INSERT INTO messages VALUES (?,?,?,?,?)',('old-user',sid,'user','어제 운동했어.','2026-12-01T00:00:00Z'))
    app=create_app(path);app.state.groq_client=FakeGroqClient('좋아!');client=TestClient(app)
    assert client.get('/api/learning/sessions/'+sid).json()['messages'][0]['text']=='어제 운동했어.'
    assert run((client,sid,app.state.groq_client,path),'chat',{'text':'오늘도 운동했어.'}).status_code==200
    with sqlite3.connect(path) as db:
        assert db.execute('SELECT COUNT(*) FROM messages').fetchone()[0]==3
        assert db.execute('SELECT COUNT(*) FROM quarantine').fetchone()[0]==0


def test_structured_truncation_and_malformed_hint_items(setup):
    fake=setup[2].chat.completions
    fake.reply_text=json.dumps({'items':[{'bad':'object'}]})
    assert run(setup,'hints',{'hint_type':'vocab'}).status_code==502
    fake.create=lambda **kw: SimpleNamespace(choices=[SimpleNamespace(finish_reason='length',message=SimpleNamespace(content='{"items":["쉬다 · 休息"]}'))])
    assert run(setup,'hints',{'hint_type':'vocab'}).status_code==502
    assert not detail(setup)['events']


def test_draft_correction_requires_real_change(setup):
    setup[2].chat.completions.reply_text=json.dumps(dict(original='안녕', correctness='needs_correction',naturalness_zh='說明',correction='안녕',explanation_zh='說明',grammar_zh='說明',alternatives=[]))
    assert run(setup,'check',{'draft':'안녕'}).status_code==502
    assert detail(setup)['counts']['check']==0
