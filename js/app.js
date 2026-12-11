'use strict';
const $ = (selector) => document.querySelector(selector);
async function loadJSON(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`無法載入資料 (${response.status})`);
  return response.json();
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
async function fetchHealth() {
  try {
    const response = await fetch('api/health');
    if (!response.ok) return null;
    return await response.json();
  } catch (error) {
    return null;
  }
}
async function home() {
  const container = $('#scenes');
  try {
    const [scenes, health] = await Promise.all([loadJSON('data/scenarios/index.json'), fetchHealth()]);
    if (health?.ai_configured) {
      const badge = $('#mode-badge');
      if (badge) { badge.innerHTML = '<i></i> AI CHAT'; badge.classList.add('is-ai'); }
      const foot = $('#home-foot');
      if (foot) foot.textContent = '✳ 已連接本機 AI 後端，進入情境將啟用多輪 AI 對話；提示與查詞仍為 Demo 資料。';
    }
    container.replaceChildren();
    const icons = ['💪', '☕', '🌿'];
    scenes.forEach((scene, index) => {
      const card = element('a', 'scene-card');
      card.href = `chat.html?scene=${encodeURIComponent(scene.id)}`;
      const top = element('div', 'card-top');
      top.append(element('span', 'card-icon', icons[index % icons.length]), element('span', 'card-number', `0${index + 1} / CONVERSATION`));
      card.append(top, element('h3', '', scene.title_zh), element('p', '', scene.description_zh));
      const bottom = element('div', 'card-bottom');
      bottom.append(element('span', '', '開始聊天'), element('span', 'arrow', '↗'));
      card.append(bottom); container.append(card);
    });
  } catch (error) { container.textContent = '情境載入失敗，請使用本機 HTTP 伺服器開啟網站後再試。'; }
}
async function chat() {
  const errorBox = $('#error');
  try {
    const id = new URLSearchParams(location.search).get('scene');
    const [index, health] = await Promise.all([loadJSON('data/scenarios/index.json'), fetchHealth()]);
    const entry = index.find((item) => item.id === id);
    if (!entry) throw new Error('找不到這個情境，請回首頁選擇。');
    const scene = await loadJSON(entry.file);
    if (scene.id !== id) throw new Error('情境資料不一致，請回首頁重新選擇。');
    $('#chat-app').hidden = false;
    $('#scene-title').textContent = scene.title_zh;
    $('#scene-description').textContent = scene.description_zh;
    $('#scene-icon').textContent = scene.emoji || '✳';
    document.title = `${scene.title_zh} — izzna`;
    const dialog = $('#word-dialog');
    const analyzeCache = new Map();
    function renderWordFields(title, fields) {
      $('#word-title').textContent = title;
      const content = $('#word-content'); content.replaceChildren();
      fields.forEach(([label, value]) => {
        const row = element('div', 'word-row');
        row.append(element('div', 'word-label', label), element('div', '', value || '未提供'));
        content.append(row);
      });
    }
    function showWord(word) {
      renderWordFields(word.surface, [
        ['中文意思', word.meaning_zh],
        ['原形', word.lemma],
        ['詞幹／詞根', word.stem_zh],
        ['詞尾／變化', word.ending_zh],
        ['文法與語氣', word.analysis_zh],
        ['例句', word.example_ko],
        ['例句意思', word.example_zh],
      ]);
      dialog.showModal();
    }
    function showAnalyzedWord(data) {
      renderWordFields(data.surface, [
        ['韓文原形', data.lemma],
        ['詞性', data.pos],
        ['繁中意思', data.meaning_zh],
        ['詞幹', data.stem_zh],
        ['助詞／時態／語尾拆解', data.ending_zh],
        ['詞形變化與縮約', data.transformation_zh],
        ['當句語意與語氣', data.context_meaning_zh],
        ['例句', data.example_ko],
        ['例句翻譯', data.example_zh],
      ]);
      dialog.showModal();
    }
    async function analyzeWord(word, sentence) {
      const cacheKey = `${sentence}\u0000${word}`;
      if (analyzeCache.has(cacheKey)) {
        showAnalyzedWord(analyzeCache.get(cacheKey));
        return;
      }
      $('#word-title').textContent = word;
      $('#word-content').replaceChildren(element('p', 'lookup-status', '解析中…'));
      dialog.showModal();
      try {
        const response = await fetch('api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scene: scene.id,
            word,
            sentence,
            messages: aiHistory.slice(-6),
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.lemma) {
          throw new Error(data.detail || `伺服器錯誤 (${response.status})`);
        }
        analyzeCache.set(cacheKey, data);
        showAnalyzedWord(data);
      } catch (error) {
        $('#word-content').replaceChildren(
          element('p', 'lookup-status', `AI 解析失敗：${error.message || '無法連線'}（未捏造解析結果，請稍後再試。）`)
        );
      }
    }
    $('#close-dialog').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    const aiAvailable = Boolean(health?.ai_configured);
    let mode = aiAvailable ? 'ai' : 'demo';
    let isSending = false;
    const aiHistory = scene.opening_ko ? [{ role: 'assistant', text: scene.opening_ko }] : [];
    let turn = 0;

    function addMessage(role, text, sourceMode = mode) {
      const row = element('div', `message-row ${role}`);
      if (role === 'assistant') row.append(element('div', 'message-avatar', '✳'));
      const wrap = element('div', 'message-wrap');
      const assistantLabel = sourceMode === 'ai' ? '친구 · AI' : '친구 · Demo';
      wrap.append(element('div', 'message-name', role === 'assistant' ? assistantLabel : '나 · 我'));
      const bubble = element('div', 'bubble');
      if (role === 'assistant') {
        if (sourceMode === 'ai') {
          text.split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part) || !/[가-힣]/.test(part)) {
              bubble.append(document.createTextNode(part));
              return;
            }
            const cleanWord = part.replace(/^[^\w가-힣]+|[^\w가-힣]+$/g, '') || part;
            const button = element('button', 'word', part);
            button.type = 'button';
            button.setAttribute('aria-label', `解析 ${cleanWord}`);
            button.addEventListener('click', () => analyzeWord(cleanWord, text));
            bubble.append(button);
          });
        } else {
          const words = [...(scene.vocabulary || [])].sort((a, b) => b.surface.length - a.surface.length);
          let remaining = text;
          while (remaining) {
            let match = null, position = remaining.length;
            words.forEach((word) => { const i = remaining.indexOf(word.surface); if (i >= 0 && i < position) { match = word; position = i; } });
            if (!match) { bubble.append(document.createTextNode(remaining)); break; }
            bubble.append(document.createTextNode(remaining.slice(0, position)));
            const button = element('button', 'word', match.surface); button.type = 'button'; button.setAttribute('aria-label', `查看 ${match.surface} 的解析`); button.addEventListener('click', () => showWord(match)); bubble.append(button);
            remaining = remaining.slice(position + match.surface.length);
          }
        }
      } else bubble.textContent = text;
      wrap.append(bubble); row.append(wrap); $('#messages').append(row); row.scrollIntoView({block:'nearest'});
    }

    function renderConversation() {
      $('#messages').replaceChildren();
      $('#chat-error').hidden = true;
      const badge = $('#mode-badge');
      const noticeText = $('#mode-notice-text');
      const toggle = $('#mode-toggle');
      const lookupLabel = $('#lookup-mode-label');
      const hintsLabel = $('#hints-mode-label');
      if (mode === 'ai') {
        if (badge) { badge.innerHTML = '<i></i> AI CHAT'; badge.classList.add('is-ai'); }
        if (noticeText) noticeText.textContent = '✳ AI 模式：對話、查韓文、右側提示與點詞解析皆由後端 LLM 依上下文生成。';
        if (toggle) { toggle.hidden = false; toggle.textContent = '切換為 Demo 模式'; }
        if (lookupLabel) lookupLabel.textContent = 'AI 動態查詞';
        if (hintsLabel) hintsLabel.textContent = 'AI 動態提示';
        aiHistory.forEach((message) => addMessage(message.role, message.text, 'ai'));
      } else {
        if (badge) { badge.innerHTML = '<i></i> DEMO MODE'; badge.classList.remove('is-ai'); }
        if (noticeText) {
          noticeText.textContent = aiAvailable
            ? '✳ Demo 模式：目前為情境固定回覆、固定提示與 Demo 詞庫，不呼叫 AI。'
            : '✳ Demo 模式：回覆由情境資料模擬，尚未連接 AI。';
        }
        if (toggle) { toggle.hidden = !aiAvailable; toggle.textContent = '切換為 AI 模式'; }
        if (lookupLabel) lookupLabel.textContent = 'Demo 詞庫';
        if (hintsLabel) hintsLabel.textContent = 'Demo 固定提示';
        const demoInitial = scene.demo_messages?.length ? scene.demo_messages : [{ role: 'assistant', text: scene.opening_ko }];
        demoInitial.forEach((message) => addMessage(message.role, message.text, 'demo'));
      }
      renderStaticOrResetHints();
    }

    function list(target, items, render) { const ul = element('ul'); items.forEach((item) => { const li = element('li'); render(li, item); ul.append(li); }); $(target).replaceChildren(ul); }
    const hintTargetMap = {
      ideas: '#ideas',
      vocab: '#vocab-hints',
      grammar: '#grammar-hints',
      sentence: '#sentence-hints',
      reference: '#reference-hints',
    };
    function renderStaticOrResetHints() {
      document.querySelectorAll('details[data-hint]').forEach((el) => { el.open = false; });
      if (mode === 'demo') {
        list('#ideas', scene.reply_ideas_zh || [], (li, item) => { li.textContent = item; });
        list('#vocab-hints', scene.vocabulary || [], (li, word) => { li.textContent = `${word.lemma} · ${word.meaning_zh}`; });
        list('#grammar-hints', scene.grammar || [], (li, grammar) => { li.append(element('strong', '', grammar.pattern), document.createTextNode(`：${grammar.explanation_zh}`)); });
        list('#sentence-hints', scene.sentence_hints || [], (li, hint) => { li.textContent = hint; });
        $('#reference-hints').replaceChildren(element('p', 'lookup-status', 'Demo 模式不提供動態參考說法。'));
      } else {
        Object.values(hintTargetMap).forEach((selector) => {
          $(selector).replaceChildren(element('p', 'lookup-status', '展開後依目前對話即時生成提示。'));
        });
      }
    }

    $('#mode-toggle')?.addEventListener('click', () => {
      if (isSending || !aiAvailable) return;
      mode = mode === 'ai' ? 'demo' : 'ai';
      renderConversation();
    });
    renderConversation();
    document.querySelectorAll('details[data-hint]').forEach((detailsEl) => {
      detailsEl.addEventListener('toggle', async () => {
        if (!detailsEl.open || mode !== 'ai') return;
        const hintType = detailsEl.dataset.hint;
        const target = $(hintTargetMap[hintType]);
        target.replaceChildren(element('p', 'lookup-status', '生成提示中…'));
        try {
          const response = await fetch('api/hints', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              scene: scene.id,
              hint_type: hintType,
              intent_zh: ($('#hint-intent')?.value || '').trim(),
              draft: $('#message-input').value,
              messages: aiHistory.slice(-10),
            }),
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok || !Array.isArray(data.items)) {
            throw new Error(data.detail || `伺服器錯誤 (${response.status})`);
          }
          list(hintTargetMap[hintType], data.items, (li, item) => { li.textContent = item; });
        } catch (error) {
          target.replaceChildren(element('p', 'lookup-status', `AI 提示失敗：${error.message || '無法連線'}（未改用 Demo 提示）`));
        }
      });
    });
    // This provider can later be replaced by a backend while the lookup UI stays unchanged.
    let lookupData;
    async function lookupChinese(query) {
      if (!lookupData) lookupData = await loadJSON('data/lookup.json');
      return lookupData.find((entry) => entry.aliases.includes(query.trim())) || null;
    }
    const draft = $('#message-input');
    const panel = $('#lookup-panel');
    const result = $('#lookup-result');
    let selectedMarker = null;
    let requestId = 0;
    function markers() {
      return [...draft.value.matchAll(/\[([^\[\]]*[\u3400-\u9fff][^\[\]]*)\]/g)]
        .map((match) => ({ text: match[0], query: match[1].trim(), start: match.index }));
    }
    function updateMarkers() {
      const container = $('#draft-markers'); container.replaceChildren();
      const found = markers();
      if (!found.length) $('#draft-warning').hidden = true;
      found.forEach((marker, index) => {
        const button = element('button', 'draft-marker', `查詢 ${marker.text}`);
        button.type = 'button';
        button.addEventListener('click', () => {
          selectedMarker = { ...marker, index, draft: draft.value };
          panel.open = true; $('#lookup-input').value = marker.query;
          runLookup(marker.query, selectedMarker);
        });
        container.append(button);
      });
    }
    function appendMarkerForms(card, formsList, marker) {
      if (!marker || !formsList.length) return;
      card.append(element('p', '', '選擇詞形後才會替換這個標記；請依句子自行調整詞尾。'));
      const forms = element('div', 'lookup-forms');
      [...new Set(formsList)].forEach((form) => {
        const button = element('button', 'insert-form', `填入 ${form}`); button.type = 'button';
        button.addEventListener('click', () => {
          if (draft.value !== marker.draft || draft.value.slice(marker.start, marker.start + marker.text.length) !== marker.text) {
            result.replaceChildren(element('p', 'lookup-status', '草稿已變更，請重新選擇要查詢的標記。')); return;
          }
          draft.setRangeText(form, marker.start, marker.start + marker.text.length, 'end');
          selectedMarker = null; updateMarkers(); draft.focus();
          result.replaceChildren(element('p', 'lookup-status', '已填入選擇的詞形，請確認是否符合句子。'));
        });
        forms.append(button);
      });
      card.append(forms);
    }
    async function runLookup(query, marker = null) {
      const currentRequest = ++requestId;
      result.replaceChildren();
      if (!query.trim()) { result.append(element('p', 'lookup-status', '請輸入想查詢的中文詞語。')); return; }
      result.append(element('p', 'lookup-status', '查詢中…'));
      try {
        if (mode === 'demo') {
          const entry = await lookupChinese(query);
          if (currentRequest !== requestId) return;
          result.replaceChildren();
          if (!entry) { result.append(element('p', 'lookup-status', 'Demo 詞庫尚未收錄這個詞語，請試試其他詞。')); return; }
          const card = element('div', 'lookup-result-card');
          card.append(element('h3', '', entry.expression_ko));
          [['原形',entry.lemma],['中文意思',entry.meaning_zh],['詞幹／詞根',entry.stem_zh],['詞尾與變化',entry.ending_zh],['使用情境與語氣',entry.usage_zh],['例句',`${entry.example_ko}　${entry.example_zh}`]].forEach(([label,value]) => {
            const row = element('p'); row.append(element('strong', '', `${label}：`), document.createTextNode(value || '未提供')); card.append(row);
          });
          appendMarkerForms(card, entry.forms || [], marker);
          result.append(card);
          return;
        }

        const response = await fetch('api/lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scene: scene.id,
            query: query.trim(),
            draft: draft.value,
            messages: aiHistory.slice(-10),
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (currentRequest !== requestId) return;
        result.replaceChildren();
        if (!response.ok) {
          result.append(element('p', 'lookup-status', `AI 查詞失敗：${data.detail || `伺服器錯誤 (${response.status})`}（未改用 Demo 詞庫）`));
          return;
        }
        if (data.status === 'unknown' || !data.candidates?.length) {
          result.append(element('p', 'lookup-status', data.note_zh || '無法確認這個詞語的意思，請試著換個說法。'));
          return;
        }
        if (data.status === 'ambiguous') {
          result.append(element('p', 'lookup-status', data.note_zh || '這個詞語有多種可能意思，請依你想表達的語意選擇：'));
        }
        data.candidates.forEach((candidate) => {
          const card = element('div', 'lookup-result-card');
          card.append(element('h3', '', candidate.recommended_form || candidate.lemma));
          const rows = [
            ['韓文原形', candidate.lemma],
            ['詞性', candidate.pos],
            ['中文意思', candidate.meaning_zh],
            ['適合語境詞形', candidate.recommended_form],
            ['詞形變化說明', candidate.conjugation_zh],
            ['例句', `${candidate.example_ko}　${candidate.example_zh}`],
          ];
          if (candidate.difference_zh) rows.push(['差異說明', candidate.difference_zh]);
          rows.forEach(([label, value]) => {
            const row = element('p'); row.append(element('strong', '', `${label}：`), document.createTextNode(value || '未提供')); card.append(row);
          });
          appendMarkerForms(card, candidate.forms || [candidate.recommended_form], marker);
          result.append(card);
        });
      } catch (error) {
        if (currentRequest === requestId) {
          const msg = mode === 'ai'
            ? 'AI 查詞連線失敗，請稍後再試（未改用 Demo 詞庫）。'
            : '詞庫載入失敗，請稍後再試。';
          result.replaceChildren(element('p', 'lookup-status', msg));
        }
      }
    }
    draft.addEventListener('input', updateMarkers);
    $('#lookup-button').addEventListener('click', () => { selectedMarker = null; runLookup($('#lookup-input').value); });
    $('#lookup-input').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); selectedMarker = null; runLookup(event.currentTarget.value); }
    });
    const sendButton = $('#chat-form .send');
    const chatError = $('#chat-error');
    const modeToggle = $('#mode-toggle');
    $('#chat-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isSending) return;
      const input = $('#message-input');
      const value = input.value.trim();
      if (!value) return;
      if (markers().length) { $('#draft-warning').hidden = false; input.focus(); return; }
      chatError.hidden = true;

      if (mode === 'demo') {
        addMessage('user', value, 'demo'); input.value = ''; updateMarkers();
        const matches = (scene.responses || []).filter((response) => response.keywords.some((keyword) => value.includes(keyword)));
        const choices = matches.length ? matches.map((match) => match.text) : scene.fallback_replies;
        addMessage('assistant', choices[turn % choices.length], 'demo'); turn++; input.focus();
        return;
      }

      isSending = true;
      sendButton.disabled = true;
      sendButton.textContent = '等待回覆…';
      if (modeToggle) modeToggle.disabled = true;

      const payloadMessages = [...aiHistory, { role: 'user', text: value }].slice(-30);
      try {
        const response = await fetch('api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scene: scene.id, messages: payloadMessages }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.reply) {
          throw new Error(data.detail || `伺服器回應錯誤 (${response.status})`);
        }
        aiHistory.push({ role: 'user', text: value }, { role: 'assistant', text: data.reply });
        addMessage('user', value, 'ai');
        addMessage('assistant', data.reply, 'ai');
        input.value = '';
        updateMarkers();
      } catch (error) {
        chatError.hidden = false;
        chatError.textContent = `AI 回覆失敗：${error.message || '無法連線至後端'}（未改用 Demo 回覆，請稍後重試或手動切換為 Demo 模式。）`;
      } finally {
        isSending = false;
        sendButton.disabled = false;
        sendButton.innerHTML = '送出 <span>↑</span>';
        if (modeToggle) modeToggle.disabled = false;
        input.focus();
      }
    });
  } catch (error) { errorBox.hidden = false; errorBox.textContent = error.message || '情境載入失敗，請使用 HTTP 伺服器開啟網站。'; }
}
if (document.body.dataset.page === 'home') home(); else chat();
