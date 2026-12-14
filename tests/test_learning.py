import json
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from server import create_app
from test_server import FakeGroqClient


@pytest.fixture
def setup(tmp_path, monkeypatch):
    monkeypatch.setenv('GROQ_API_KEY', 'test')
    monkeypatch.setenv('GROQ_MODEL', 'test-model')
    path = tmp_path / 'private' / 'learning.sqlite3'
    app = create_app(path)
    fake = FakeGroqClient('좋아!')
    app.state.groq_client = fake
    client = TestClient(app)
    sid = str(uuid4())
    assert client.post('/api/learning/sessions', json={'id': sid, 'scene': 'free-chat'}).status_code == 200
    return client, sid, fake, path


def run(setup, kind, payload=None, aid=None):
    client, sid, _, _ = setup
    return client.post('/api/learning/actions/' + kind, json={'id': aid or str(uuid4()), 'session_id': sid, 'payload': payload or {}})


def detail(setup):
    return setup[0].get('/api/learning/sessions/' + setup[1]).json()


def test_restart_retry_and_conflict(setup):
    aid = str(uuid4())
    assert run(setup, 'chat', {'text': '오늘 쉬었어.'}, aid).status_code == 200
    assert run(setup, 'chat', {'text': '오늘 쉬었어.'}, aid).status_code == 200
    assert len(setup[2].chat.completions.calls) == 1
    assert run(setup, 'chat', {'text': '다른 문장'}, aid).status_code == 409
    assert len(detail(setup)['messages']) == 3
    restarted = TestClient(create_app(setup[3]))
    assert restarted.get('/api/learning/sessions/' + setup[1]).json() == detail(setup)
    assert restarted.get('/.local/learning.sqlite3').status_code == 404
    assert restarted.get('/learning.py').status_code == 404


def test_hints_only_count_after_display_and_ack_is_idempotent(setup):
    setup[2].chat.completions.reply_text = json.dumps({'items': ['쉬다 · 休息']})
    aid = str(uuid4())
    assert run(setup, 'hints', {'hint_type': 'vocab'}, aid).status_code == 200
    assert detail(setup)['counts']['hints'] == 0
    for _ in range(2):
        assert setup[0].post('/api/learning/display/' + aid).status_code == 200
    assert detail(setup)['counts']['hints'] == 1
    assert detail(setup)['counts']['errors'] == 0


def test_failure_and_unknown_lookup_are_not_learning(setup):
    setup[2].chat.completions.error = RuntimeError('failed')
    assert run(setup, 'chat', {'text': '안녕'}).status_code == 502
    assert len(detail(setup)['messages']) == 1
    assert not detail(setup)['events']
    setup[2].chat.completions.error = None
    setup[2].chat.completions.reply_text = json.dumps({'status': 'unknown', 'candidates': [], 'note_zh': '不確定'})
    aid = str(uuid4())
    assert run(setup, 'lookup', {'query': '測試'}, aid).status_code == 200
    setup[0].post('/api/learning/display/' + aid)
    assert detail(setup)['counts']['lookup'] == 0


def test_draft_not_message_or_error_and_natural_original_preserved(setup):
    original = '근육통 장난 아니야!'
    result = dict(original=original, correctness='correct', naturalness_zh='自然', correction='', explanation_zh='自然口語', grammar_zh='아니다 → 아니야', alternatives=[])
    setup[2].chat.completions.reply_text = json.dumps(result)
    assert run(setup, 'check', {'draft': original}).json() == result
    assert len(detail(setup)['messages']) == 1
    assert detail(setup)['counts']['errors'] == 0
    assert detail(setup)['counts']['check'] == 1
    result['original'] = '捏造'
    setup[2].chat.completions.reply_text = json.dumps(result)
    assert run(setup, 'check', {'draft': original}).status_code == 502
    assert detail(setup)['counts']['check'] == 1


def test_empty_review_does_not_call_llm(setup):
    assert run(setup, 'review').json()['observations'] == []
    assert not setup[2].chat.completions.calls


@pytest.mark.parametrize('bad_source', ['fake', 'assistant', 'wrong_text'])
def test_review_rejects_forged_evidence(setup, bad_source):
    run(setup, 'chat', {'text': '오늘 쉬었어.'})
    messages = detail(setup)['messages']
    mid = messages[1]['id']
    original = messages[1]['text']
    if bad_source == 'fake': mid = 'fake'
    if bad_source == 'assistant': mid = messages[2]['id']; original = messages[2]['text']
    if bad_source == 'wrong_text': original = '오늘 쉬어.'
    setup[2].chat.completions.reply_text = json.dumps({'observations': [dict(message_id=mid, original=original, kind='error', correction='오늘 쉬었어.', explanation_zh='說明', grammar_zh='文法', practice_zh='複習')]})
    assert run(setup, 'review').status_code == 502
    assert detail(setup)['counts']['review'] == 0


def test_valid_review_separate_exposure_and_evidence_counts(setup):
    run(setup, 'chat', {'text': '오늘 쉬었어.'})
    msg = detail(setup)['messages'][1]
    result = {'observations': [dict(message_id=msg['id'], original=msg['text'], kind='correct_usage', correction='', explanation_zh='正確使用', grammar_zh='쉬다 → 쉬었어', practice_zh='下次換情境試用')]}
    setup[2].chat.completions.reply_text = json.dumps(result)
    for _ in range(2):
        response = run(setup, 'review')
        assert response.status_code == 200
    counts = detail(setup)['counts']
    assert counts['review'] == 2 and counts['correct_usages'] == 1 and counts['errors'] == 0
    assert setup[0].delete('/api/learning').status_code == 200
    assert setup[0].get('/api/learning/sessions').json() == []
    assert setup[0].get('/api/learning/sessions/' + setup[1]).status_code == 404
    assert run(setup, 'chat', {'text': '안녕'}).status_code == 404


def test_scene_validation_and_no_demo_endpoint(setup):
    assert setup[0].post('/api/learning/sessions', json={'id': str(uuid4()), 'scene': 'missing'}).status_code == 404
    assert run(setup, 'demo').status_code == 404
    assert run(setup, 'chat', {'text': ''}).status_code == 422


def test_successful_lookup_analyze_are_separate_from_errors(setup):
    candidate = dict(lemma='쉬다', pos='動詞', meaning_zh='休息', recommended_form='쉬어', forms=['쉬어'], conjugation_zh='쉬다 → 쉬어', example_ko='오늘 쉬어.', example_zh='今天休息。', difference_zh='')
    setup[2].chat.completions.reply_text = json.dumps({'status': 'ok', 'candidates': [candidate], 'note_zh': ''})
    aid = str(uuid4())
    assert run(setup, 'lookup', {'query': '休息'}, aid).status_code == 200
    setup[0].post('/api/learning/display/' + aid)
    setup[2].chat.completions.reply_text = '오늘 쉬었어.'
    run(setup, 'chat', {'text': '안녕'})
    analysis = dict(surface='쉬었어', lemma='쉬다', pos='動詞', meaning_zh='休息了', stem_zh='쉬-', ending_zh='-었어', transformation_zh='쉬다 → 쉬었어', context_meaning_zh='休息了', example_ko='어제 쉬었어.', example_zh='昨天休息了。')
    setup[2].chat.completions.reply_text = json.dumps(analysis)
    aid = str(uuid4())
    assert run(setup, 'analyze', {'word': '쉬었어', 'sentence': '오늘 쉬었어.'}, aid).status_code == 200
    assert detail(setup)['counts']['analyze'] == 0
    setup[0].post('/api/learning/display/' + aid)
    counts = detail(setup)['counts']
    assert counts['lookup'] == counts['analyze'] == 1
    assert counts['errors'] == counts['correct_usages'] == 0
    assert run(setup, 'analyze', {'word': 'fake', 'sentence': 'fake'}).status_code == 422


def test_error_evidence_and_correct_usage_remain_distinct(setup):
    run(setup, 'chat', {'text': '어제 쉬어요.'})
    msg = detail(setup)['messages'][1]
    setup[2].chat.completions.reply_text = json.dumps({'observations': [dict(message_id=msg['id'], original=msg['text'], kind='error', correction='어제 쉬었어요.', explanation_zh='昨天應搭配過去式。', grammar_zh='쉬- + -었어요', practice_zh='練習過去式')]})
    assert run(setup, 'review').status_code == 200
    counts = detail(setup)['counts']
    assert counts['errors'] == 1 and counts['correct_usages'] == 0
    assert detail(setup)['events'][-1]['result']['observations'][0]['message_id'] == msg['id']
