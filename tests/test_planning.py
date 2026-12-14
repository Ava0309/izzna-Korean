import json
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from server import create_app
from test_learning import setup, run


@pytest.mark.parametrize('support,fail,empty', [(False,False,False),(True,False,False),(False,True,False),(False,False,True)])
def test_loop(setup, support, fail, empty):
    client, sid, fake, path = setup
    assert client.post('/api/learning/plans').json()['status'] == 'insufficient'
    # A real successful displayed grammar/vocabulary event seeds the plan.
    fake.chat.completions.reply_text = json.dumps({'items':['쉬다 · 休息']})
    aid = str(uuid4())
    run(setup, 'hints', {'hint_type':'vocab'}, aid)
    client.post('/api/learning/display/'+aid)
    plan = client.post('/api/learning/plans').json()
    assert plan['target'] == '쉬다' and plan['scene'] != 'free-chat'
    assert plan['sources'][0]['event_id'] == aid
    started = client.post('/api/learning/plans/'+plan['id']+'/start').json()
    practice = (client, started['session_id'], fake, path)
    assert client.post('/api/learning/plans/'+plan['id']+'/start').json()['session_id'] == started['session_id']
    if support:
        aid = str(uuid4()); run(practice,'hints',{'hint_type':'vocab'},aid); client.post('/api/learning/display/'+aid)
    fake.chat.completions.reply_text = '좋아!'
    run(practice,'chat',{'text':'오늘 좀 쉬었어.'})
    assert '쉬다' in fake.chat.completions.calls[-1]['messages'][1]['content']
    detail = client.get('/api/learning/sessions/'+started['session_id']).json()
    msg = detail['messages'][1]
    observation = dict(message_id=msg['id'],original=msg['text'],kind='correct_usage',correction='',explanation_zh='自然使用目標',grammar_zh='쉬다 → 쉬었어',practice_zh='換情境')
    fake.chat.completions.reply_text = json.dumps({'observations':[] if empty else [observation]})
    if fail: fake.chat.completions.error = RuntimeError('offline')
    result = client.post('/api/learning/plans/'+plan['id']+'/finish').json()
    expected = 'unconfirmed' if fail or empty else ('assisted' if support else 'independent')
    assert result['result']['outcome'] == expected
    assert result['priority_after'] == plan['priority_before'] - (expected == 'independent')
    restored = TestClient(create_app(path)).get('/api/learning/plans/'+plan['id']).json()
    assert restored == result
    if expected != 'unconfirmed':
        assert result['result']['reflection']['observations'][0]['message_id'] == msg['id']
        assert client.post('/api/learning/plans/'+plan['id']+'/finish').json() == result
