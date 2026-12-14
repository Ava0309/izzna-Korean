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
            payload = json.loads(kw['messages'][-1]['content'])
            items = ['分享今天做了什麼', '問朋友最近的生活'] if payload['hint_type'] == 'ideas' else ['쉬다 · 休息']
            content = json.dumps({'items':items})
        elif '詞語查詢助手' in system:
            content = json.dumps({'status':'ok','note_zh':'保留完整意圖，先試著組句。','candidates':[dict(lemma='쉬다',pos='動詞',meaning_zh='休息',recommended_form='쉬어',forms=['쉬어'],conjugation_zh='쉬- + -어 → 쉬어',example_ko='오늘 쉬어.',example_zh='今天休息。',difference_zh='')]})
        elif '詞語與文法解析助手' in system:
            payload = json.loads(kw['messages'][-1]['content'])
            content = json.dumps(dict(surface=payload['word'],lemma='쉬다',pos='動詞',meaning_zh='休息',stem_zh='쉬-',ending_zh='-었어',transformation_zh='쉬- + -었어',context_meaning_zh='過去式、半語',example_ko='오늘 쉬었어.',example_zh='今天休息了。'))
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])
app.state.groq_client = SimpleNamespace(chat=SimpleNamespace(completions=Completion()))

# Exercise deployment under a repository prefix as well as at localhost root.
from fastapi import FastAPI
root_app = FastAPI()
root_app.mount('/izzna-Korean', app)
root_app.mount('/', app)
app = root_app
