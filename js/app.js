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
      if (badge) { badge.innerHTML = '<i></i> AI 聊天'; badge.classList.add('is-ai'); }
      const foot = $('#home-foot');
      if (foot) foot.textContent = '✳ 已連接本機 AI 後端，進入情境將啟用多輪 AI 對話與按需學習輔助。';
    }
    container.replaceChildren();
    const icons = ['💪', '☕', '🌿'];
    scenes.forEach((scene, index) => {
      const card = element('a', 'scene-card');
      card.href = `chat.html?scene=${encodeURIComponent(scene.id)}`;
      const top = element('div', 'card-top');
      top.append(element('span', 'card-icon', icons[index % icons.length]), element('span', 'card-number', `0${index + 1} / 聊天`));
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

    $('#scene-title').textContent = scene.title_zh;
    $('#scene-description').textContent = scene.description_zh;
    $('#scene-icon').textContent = scene.emoji || '✳';
    document.title = `${scene.title_zh} — izzna`;
    const sessionKey = `izzna-session:${scene.id}`;
    let learningSession = null;
    let sessionPromise = null;
    let learningBusy = 0;
    let pendingChat = null;
    let clearing = false;
    async function memoryRequest(path, options = {}) {
      if (clearing && options.method !== 'DELETE') throw new Error('正在清除紀錄，請稍候。');
      learningBusy++;
      try {
        const response = await fetch(`api/learning${path}`, options);
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : '學習紀錄讀寫失敗');
        return data;
      } finally { learningBusy--; }
    }
    const jsonOptions = (body) => ({method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    async function loadSession() {
      if (learningSession) return learningSession;
      const planId = new URLSearchParams(location.search).get('plan');
      if (planId) {
        const plan = await memoryRequest(`/plans/${planId}`);
        if (plan.scene !== scene.id || !plan.session_id) throw new Error('練習與情境不符');
        learningSession = await memoryRequest(`/sessions/${plan.session_id}`);
        return learningSession;
      }
      let saved = localStorage.getItem(sessionKey);
      if (saved) {
        try { learningSession = await memoryRequest(`/sessions/${saved}`); return learningSession; }
        catch (error) {
          // Recreate only after a confirmed deletion, not after a network failure.
          const sessions = await memoryRequest('/sessions');
          if (sessions.some(item => item.id === saved)) throw error;
        }
      }
      saved = crypto.randomUUID();
      learningSession = await memoryRequest('/sessions', jsonOptions({id: saved, scene: scene.id}));
      localStorage.setItem(sessionKey, saved);
      return learningSession;
    }
    async function ensureSession() {
      if (!sessionPromise) sessionPromise = loadSession().finally(() => { sessionPromise = null; });
      return sessionPromise;
    }
    async function learningFetch(path, options) {
      if (clearing) throw new Error('正在清除紀錄，請稍候。');
      const current = await ensureSession();
      const kind = path.split('/').pop();
      const payload = JSON.parse(options.body);
      if (kind === 'chat') payload.text = payload.messages.at(-1).text;
      delete payload.messages;
      const fingerprint = JSON.stringify(payload);
      let actionId = crypto.randomUUID();
      if (kind === 'chat') {
        if (pendingChat?.fingerprint === fingerprint) actionId = pendingChat.id;
        else pendingChat = {fingerprint, id: actionId};
      }
      learningBusy++;
      try {
        const fetched = await fetch(`api/learning/actions/${kind}`, jsonOptions({id: actionId, session_id: current.id, payload}));
        const response = new Response(await fetched.text(), {status: fetched.status, headers: fetched.headers});
        response.learningActionId = actionId;
        return response;
      } finally { learningBusy--; }
    }
    async function recordDisplayed(response) {
      try { await memoryRequest(`/display/${response.learningActionId}`, jsonOptions({})); }
      catch (error) { $('#memory-status').textContent = '結果已顯示，但紀錄確認失敗；請重新操作後確認歷史紀錄。'; }
    }
    if (health?.ai_configured) await ensureSession();
    const dialog = $('#word-dialog');
    const analyzeCache = new Map();
    let analyzeRequest = 0;
    let modeVersion = 0;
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
      const token = ++analyzeRequest;
      const version = modeVersion;
      const cacheKey = `${sentence}\u0000${word}`;
      if (analyzeCache.has(cacheKey)) {
        showAnalyzedWord(analyzeCache.get(cacheKey));
        return;
      }
      $('#word-title').textContent = word;
      $('#word-content').replaceChildren(element('p', 'lookup-status', '解析中…'));
      dialog.showModal();
      try {
        const response = await learningFetch('api/analyze', {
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
        if (mode !== 'ai' || !dialog.open || token !== analyzeRequest || version !== modeVersion) return;
        analyzeCache.set(cacheKey, data);
        showAnalyzedWord(data);
        await recordDisplayed(response);
      } catch (error) {
        if (mode !== 'ai' || !dialog.open || token !== analyzeRequest || version !== modeVersion) return;
        $('#word-content').replaceChildren(
          element('p', 'lookup-status', `AI 解析失敗：${error.message || '無法連線'}（未捏造解析結果，請稍後再試。）`)
        );
      }
    }
    dialog.addEventListener('close', () => { analyzeRequest++; });
    $('#close-dialog').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    const aiAvailable = Boolean(health?.ai_configured);
    let mode = aiAvailable ? 'ai' : 'demo';
    let isSending = false;
    const aiHistory = learningSession ? learningSession.messages.filter(m => !m.quarantined).map(({role, text}) => ({role, text})) : (scene.opening_ko ? [{ role: 'assistant', text: scene.opening_ko }] : []);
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
        if (badge) { badge.innerHTML = '<i></i> AI 聊天'; badge.classList.add('is-ai'); }
        if (noticeText) noticeText.textContent = '✳ AI 聊天：需要時再查詞、看提示或回顧，照自己的步調聊。';
        if (toggle) { toggle.hidden = false; toggle.textContent = '切換為 Demo 模式'; }
        if (lookupLabel) lookupLabel.textContent = 'AI 動態查詞';
        if (hintsLabel) hintsLabel.textContent = 'AI 動態提示';
        aiHistory.forEach((message) => addMessage(message.role, message.text, 'ai'));
      } else {
        if (badge) { badge.innerHTML = '<i></i> 示範模式'; badge.classList.remove('is-ai'); }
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
      if (isSending || clearing || !aiAvailable) return;
      modeVersion++;
      requestId++; analyzeRequest++;
      dialog.close(); memoryDialog.close();
      result.replaceChildren();
      mode = mode === 'ai' ? 'demo' : 'ai';
      renderConversation();
    });
    renderConversation();
    const hintRequests = new Map();
    document.querySelectorAll('details[data-hint]').forEach((detailsEl) => {
      detailsEl.addEventListener('toggle', async () => {
        if (!detailsEl.open || mode !== 'ai') return;
        const hintType = detailsEl.dataset.hint;
        const hintToken = crypto.randomUUID();
        const version = modeVersion;
        hintRequests.set(hintType, hintToken);
        const target = $(hintTargetMap[hintType]);
        target.replaceChildren(element('p', 'lookup-status', '生成提示中…'));
        try {
          const response = await learningFetch('api/hints', {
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
          if (mode !== 'ai' || version !== modeVersion || !detailsEl.open || hintRequests.get(hintType) !== hintToken) return;
          list(hintTargetMap[hintType], data.items, (li, item) => { li.textContent = item; });
          await recordDisplayed(response);
        } catch (error) {
          if (mode !== 'ai' || version !== modeVersion || !detailsEl.open || hintRequests.get(hintType) !== hintToken) return;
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
      const version = modeVersion;
      result.replaceChildren();
      if (!query.trim()) { result.append(element('p', 'lookup-status', '請輸入想查詢的中文詞語。')); return; }
      result.append(element('p', 'lookup-status', '查詢中…'));
      try {
        if (mode === 'demo') {
          const entry = await lookupChinese(query);
          if (currentRequest !== requestId || version !== modeVersion || mode !== 'demo' || !panel.open) return;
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

        const response = await learningFetch('api/lookup', {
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
        if (currentRequest !== requestId || mode !== 'ai' || version !== modeVersion || !panel.open) return;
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
        if (panel.open) await recordDisplayed(response);
      } catch (error) {
        if (currentRequest === requestId && version === modeVersion && panel.open) {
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
    const memoryDialog = $('#memory-dialog');
    const memoryContent = $('#memory-content');
    let memoryVersion = 0;
    memoryDialog.addEventListener('close', () => { memoryVersion++; });
    $('#close-memory').addEventListener('click', () => memoryDialog.close());
    function showMemory(title) {
      memoryVersion++;
      $('#clear-learning').hidden = title !== '歷史學習紀錄';
      $('#memory-title').textContent = title;
      memoryContent.replaceChildren();
      if (!memoryDialog.open) memoryDialog.showModal();
    }
    function row(label, value) {
      if (value) memoryContent.append(element('p', '', `${label}：${value}`));
    }
    function renderReflection(data, isDraft, includeExposures = true) {
      if (isDraft) {
        row('原始草稿（尚未送出）', data.original);
        row('正確性', {correct:'正確', needs_correction:'需要修正', uncertain:'無法確定'}[data.correctness]);
        row('自然度', data.naturalness_zh); row('必要修正', data.correction);
        row('說明', data.explanation_zh); row('文法與詞形', data.grammar_zh);
        data.alternatives.forEach(value => row('可選替代表達（不代表原句錯誤）', value));
      } else {
        row('回顧範圍', '最近最多 30 則訊息及 30 筆已顯示輔助紀錄；單次正確不代表完全掌握。');
        if (!data.observations.length) row('回饋', '目前沒有足夠證據可列出錯誤或正確用法。');
        data.observations.forEach(item => {
          memoryContent.append(element('hr'));
          row(item.kind === 'error' ? '實際錯誤' : '表現良好的用法', item.original);
          row('可以這樣修正', item.correction);
          row('說明', item.explanation_zh); row('文法與詞形', item.grammar_zh); row('建議加強', item.practice_zh);
        });
        if (includeExposures && data.exposures?.length) {
          const help = element('details'); help.append(element('summary', '', '這次用過的輔助（查過不等於答錯）'));
          renderEvents(data.exposures, help); memoryContent.append(help);
        }
      }
    }
    function renderEvents(events, container = memoryContent) {
      const labels = {lookup:'中文查詞', analyze:'點詞解析', hints:'已顯示提示', check:'草稿檢查', review:'對話回顧'};
      events.filter(e => e.kind !== 'chat').forEach(event => {
        const section = element('details'); section.append(element('summary', '', `${labels[event.kind]} ${event.created_at || ''}`));
        if (event.kind === 'check' || event.kind === 'review') {
          const button = element('button', 'lookup-button', '查看回饋'); button.type = 'button';
          button.addEventListener('click', () => { showMemory(labels[event.kind]); renderReflection(event.result, event.kind === 'check'); }); section.append(button);
        } else {
          const fields = {query:'中文查詢', hint_type:'提示種類', items:'提示內容', surface:'所點詞語', lemma:'原形', pos:'詞性', meaning_zh:'中文意思', recommended_form:'適合語境詞形', forms:'詞形', conjugation_zh:'詞形變化', stem_zh:'詞幹', ending_zh:'詞尾', transformation_zh:'變形與縮約', context_meaning_zh:'當句語意', example_ko:'例句', example_zh:'例句翻譯', difference_zh:'差異', note_zh:'補充說明'};
          const hintNames = {ideas:'回覆方向', vocab:'單字', grammar:'文法', sentence:'句型', reference:'參考說法'};
          function appendFields(data) {
            Object.entries(data).forEach(([key, value]) => {
              if (key === 'candidates') { value.forEach(appendFields); return; }
              if (!fields[key] || !value) return;
              const display = key === 'hint_type' ? hintNames[value] : (Array.isArray(value) ? value.join('；') : value);
              section.append(element('p', '', `${fields[key]}：${display}`));
            });
          }
          appendFields(event.result);
        }
        container.append(section);
      });
    }
    async function reflectDraftOrReview(kind, button) {
      if (mode !== 'ai') { $('#memory-status').textContent = 'Demo 不產生學習回饋，請切換 AI 模式。'; return; }
      if (isSending || clearing) { $('#memory-status').textContent = '請等這則聊天完成後再回顧。'; return; }
      const original = draft.value;
      button.disabled = true;
      showMemory(kind === 'check' ? '檢查這句' : '學習回顧'); row('狀態', '分析中…');
      const token = memoryVersion;
      try {
        const response = await learningFetch(`api/${kind}`, jsonOptions(kind === 'check' ? {draft: original} : {}));
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || '回饋失敗');
        if (token !== memoryVersion || !memoryDialog.open) return;
        memoryContent.replaceChildren(); renderReflection(data, kind === 'check');
      } catch (error) { if (token === memoryVersion && memoryDialog.open) memoryContent.replaceChildren(element('p', '', error.message + '，可關閉後重試。')); }
      finally { button.disabled = false; }
    }
    $('#check-sentence').addEventListener('click', event => reflectDraftOrReview('check', event.currentTarget));
    $('#review-session').addEventListener('click', event => reflectDraftOrReview('review', event.currentTarget));
    $('#learning-history').addEventListener('click', async () => {
      showMemory('歷史學習紀錄');
      row('狀態', '讀取中…');
      const token = memoryVersion;
      try {
        const sessions = await memoryRequest('/sessions');
        if (token !== memoryVersion || !memoryDialog.open) return;
        memoryContent.replaceChildren();
        if (!sessions.length) row('紀錄', '尚無學習紀錄。');
        sessions.forEach(session => {
          const button = element('button', 'lookup-button', `${index.find(x => x.id === session.scene)?.title_zh || '聊天'} · ${new Date(session.created_at).toLocaleString('zh-TW')}`); button.type = 'button';
          button.addEventListener('click', async () => {
            const detailToken = ++memoryVersion;
            button.disabled = true;
            try {
              const detail = await memoryRequest(`/sessions/${session.id}`);
              if (detailToken !== memoryVersion || !memoryDialog.open) return;
              showMemory('會話紀錄');

              row('聊天紀錄', `${detail.counts.messages} 則訊息`);
              row('用過的輔助', `查詞 ${detail.counts.lookup} 次、點詞 ${detail.counts.analyze} 次、提示 ${detail.counts.hints} 次；求助不等於答錯。`);
              row('回顧發現', `${detail.counts.correct_usages} 個正確用法、${detail.counts.errors} 個待練習問題。`);
              (detail.practice_results || []).forEach(item => row(item.target, {independent:'曾無輔助正確使用', assisted:'曾有輔助正確使用', needs_practice:'這次需要再練習'}[item.outcome] || '尚待確認'));
              if (detail.quarantined_events) row('舊資料', '部分異常回覆與相關分析已隔離，原始紀錄仍保留。');
              detail.messages.forEach(message => row(message.role === 'user' ? '我' : '朋友', message.quarantined ? '這則舊回覆已隔離，不再用於聊天或學習。' : message.text));
              renderEvents(detail.events);
            } catch (error) { if (detailToken === memoryVersion && memoryDialog.open) row('錯誤', error.message); }
            finally { button.disabled = false; }
          }); memoryContent.append(button);
        });
      } catch (error) { if (token === memoryVersion && memoryDialog.open) row('錯誤', error.message); }
    });
    $('#clear-learning').addEventListener('click', async () => {
      if (learningBusy || isSending || sessionPromise || clearing) { $('#memory-status').textContent = '請等待目前請求結束後再清除。'; return; }
      if (!confirm('確定清除所有本機學習紀錄？此操作無法復原。')) return;
      clearing = true;
      try {
        await memoryRequest('', {method:'DELETE'});
        Object.keys(localStorage).filter(key => key.startsWith('izzna-session:')).forEach(key => localStorage.removeItem(key));
        learningSession = null; pendingChat = null; analyzeCache.clear();
        modeVersion++; requestId++; analyzeRequest++; practiceId = null;
        result.replaceChildren(); dialog.close();
        const cleanUrl = new URL(location.href); cleanUrl.searchParams.delete('plan'); history.replaceState(null, '', cleanUrl);
        $('#finish-practice').hidden = true; $('#exit-practice').hidden = true;
        aiHistory.splice(0, aiHistory.length, ...(scene.opening_ko ? [{role:'assistant', text:scene.opening_ko}] : []));
        renderConversation(); memoryDialog.close();
        $('#memory-status').textContent = '已清除本機學習紀錄。';
      } catch (error) { $('#memory-status').textContent = error.message; }
      finally { clearing = false; }
    });
    let practiceId = new URLSearchParams(location.search).get('plan');
    function planButton(label, action) {
      const button = element('button', 'lookup-button', label); button.type = 'button';
      button.addEventListener('click', async () => {
        if (learningBusy || isSending) return;
        button.disabled = true;
        const token = memoryVersion;
        try { await action(token); } catch (error) { row('暫時無法完成', error.message); }
        finally { button.disabled = false; }
      });
      memoryContent.append(button);
    }
    async function showPlan(plan, expectedVersion = null) {
      if (expectedVersion !== null && (expectedVersion !== memoryVersion || !memoryDialog.open)) return;
      showMemory('個人化練習');
      if (plan.status === 'insufficient') { row('提示', plan.message); return; }
      row('這次練習', plan.target);
      row('為什麼練習', plan.reason);
      row('換個話題', index.find(x => x.id === plan.scene)?.title_zh || '日常聊天');
      row('怎麼開始', plan.goal);
      const states = {planned:'準備好了，隨時開始', active:'練習中，可以繼續聊天', completed:'這輪練習已完成', skipped:'已略過，保留原本紀錄'};
      row('目前進度', states[plan.status]);
      const outcomes = {independent:'這次能獨立使用，下次會減少複習頻率。', assisted:'這次借助提示完成，之後再換個話題試試。', needs_practice:'已找到需要練習的地方，下次會優先安排。', unconfirmed:'目前還沒有足夠證據，可以繼續聊或稍後再試。'};
      row('這次的收穫', outcomes[plan.result.outcome]);
      row('狀態', plan.result.message);
      if (plan.result.reflection) renderReflection(plan.result.reflection, false, false);
      if (plan.status === 'planned' || plan.status === 'active') {
        planButton(plan.session_id ? '繼續練習' : '開始練習', async token => {
          const started = await memoryRequest(`/plans/${plan.id}/start`, jsonOptions({}));
          if (token !== memoryVersion || !memoryDialog.open) return;
          location.href = `chat.html?scene=${encodeURIComponent(started.scene)}&plan=${started.id}`;
        });
        if (plan.result.message) planButton('重試回顧', async token => showPlan(await memoryRequest(`/plans/${plan.id}/finish`, jsonOptions({})), token));
        planButton('略過這個練習', async token => {
          await memoryRequest(`/plans/${plan.id}/skip`, jsonOptions({}));
          if (token !== memoryVersion || !memoryDialog.open) return;
          if (practiceId === plan.id) { location.href = `chat.html?scene=${encodeURIComponent(scene.id)}`; return; }
          await showPlan(await memoryRequest('/plans', jsonOptions({})), token);
        });
      } else {
        planButton('下一個練習', async token => showPlan(await memoryRequest('/plans', jsonOptions({})), token));
      }
      planButton('回到一般聊天', async () => { location.href = `chat.html?scene=${encodeURIComponent(scene.id)}`; });
    }
    $('#personal-practice').addEventListener('click', async () => {
      if (mode !== 'ai') { $('#memory-status').textContent = '個人化練習僅供 AI 模式使用。'; return; }
      if (learningBusy || isSending) return;
      showMemory('個人化練習'); row('狀態', '整理練習中…');
      const token = memoryVersion;
      try { const plan = await memoryRequest('/plans', jsonOptions({})); if (token === memoryVersion && memoryDialog.open) await showPlan(plan); }
      catch (error) { $('#memory-status').textContent = error.message; }
    });
    $('#finish-practice').hidden = !practiceId;
    $('#finish-practice').addEventListener('click', async event => {
      if (mode !== 'ai' || isSending || learningBusy) return;
      const button = event.currentTarget; button.disabled = true;
      showMemory('練習回顧'); row('狀態', '整理這次練習…');
      const token = memoryVersion;
      try { const plan = await memoryRequest(`/plans/${practiceId}/finish`, jsonOptions({})); if (token === memoryVersion && memoryDialog.open) await showPlan(plan); }
      catch (error) { $('#memory-status').textContent = error.message; }
      finally { button.disabled = false; }
    });
    if (practiceId && mode === 'ai') {
      const plan = await memoryRequest(`/plans/${practiceId}`);
      $('#memory-status').textContent = `練習目標：${plan.goal}`;
    }
    $('#exit-practice').hidden = !practiceId;
    $('#exit-practice').addEventListener('click', () => { location.href = `chat.html?scene=${encodeURIComponent(scene.id)}`; });
    $('#new-conversation').addEventListener('click', async () => {
      if (mode !== 'ai' || learningBusy || isSending || clearing) return;
      if (practiceId) { location.href = `chat.html?scene=${encodeURIComponent(scene.id)}`; return; }
      try {
        const saved = crypto.randomUUID();
        learningSession = await memoryRequest('/sessions', jsonOptions({id:saved, scene:scene.id}));
        localStorage.setItem(sessionKey, saved);
        pendingChat = null; analyzeCache.clear(); modeVersion++;
        aiHistory.splice(0, aiHistory.length, ...learningSession.messages.map(({role,text}) => ({role,text})));
        result.replaceChildren(); renderConversation();
        $('#memory-status').textContent = '已開始新聊天，舊對話仍保留在學習紀錄。';
      } catch (error) { $('#memory-status').textContent = error.message; }
    });
    $('#chat-app').hidden = false;
    $('#chat-loading').hidden = true;
    const sendButton = $('#chat-form .send');
    const chatError = $('#chat-error');
    const modeToggle = $('#mode-toggle');
    $('#chat-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isSending || clearing) return;
      const input = $('#message-input');
      const submittedDraft = input.value;
      const value = submittedDraft.trim();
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
        const response = await learningFetch('api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scene: scene.id, messages: payloadMessages }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.reply) {
          throw new Error(data.detail || `伺服器回應錯誤 (${response.status})`);
        }
        pendingChat = null;
        aiHistory.push({ role: 'user', text: value }, { role: 'assistant', text: data.reply });
        addMessage('user', value, 'ai');
        addMessage('assistant', data.reply, 'ai');
        if (input.value === submittedDraft) input.value = '';
        updateMarkers();
        renderStaticOrResetHints();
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
  } catch (error) { $('#chat-loading').hidden = true; errorBox.hidden = false; errorBox.textContent = error.message || '情境載入失敗，請使用 HTTP 伺服器開啟網站。'; }
}
if (document.body.dataset.page === 'home') home(); else chat();
