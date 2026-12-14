import os, sys, json, tempfile
from types import SimpleNamespace
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import create_app
os.environ['GROQ_API_KEY'] = 'mock-only'
os.environ['GROQ_MODEL'] = 'mock-model'
temporary_memory = tempfile.TemporaryDirectory(prefix='izzna-ui-')
app = create_app(Path(temporary_memory.name) / 'learning.sqlite3')
class Completion:
    def create(self, **kw):
        system = kw['messages'][0]['content']
        content = '오늘 잘 쉬었어!'
        if 'JSON schema:' in system:
            context = json.loads(kw['messages'][-1]['content'])
            if 'draft' in context:
                content = json.dumps(dict(original=context['draft'], correctness='correct', naturalness_zh='自然', correction='', explanation_zh='自然口語', grammar_zh='쉬다 → 쉬었어', alternatives=[]))
            else:
                user = next(m for m in context['messages'] if m['role'] == 'user')
                content = json.dumps({'observations':[dict(message_id=user['id'], original=user['text'], kind='correct_usage', correction='', explanation_zh='自然', grammar_zh='過去式', practice_zh='換情境試用')]})
        elif '漸進式提示助手' in system:
            content = json.dumps({'items':['쉬다 · 休息']})
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])
app.state.groq_client = SimpleNamespace(chat=SimpleNamespace(completions=Completion()))
