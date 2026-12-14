const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const base='http://127.0.0.1:8765';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.request.delete(base+'/api/learning');
 await page.goto(base+'/chat.html?scene=free-chat');
 await page.locator('#chat-app').waitFor({state:'visible'});
 const draft=page.locator('#message-input');
 // A new draft typed while a response is in flight must survive.
 await page.route('**/api/learning/actions/chat',async route=>{await new Promise(r=>setTimeout(r,350));await route.continue();});
 await draft.fill('오늘 운동했어.');await page.locator('.send').click();
 await draft.fill('다음에 보낼 초안');
 await page.locator('.message-row.user').waitFor();
 assert.equal(await draft.inputValue(),'다음에 보낼 초안');
 await page.unroute('**/api/learning/actions/chat');
 // Lookup, selected marker replacement, hints and word analysis preserve drafts.
 await draft.fill('오늘 [休息]');await page.locator('.draft-marker').click();
 await page.getByRole('button',{name:'填入 쉬어',exact:true}).click();
 assert.equal(await draft.inputValue(),'오늘 쉬어');
 await page.locator('#lookup-input').fill('我不是不想出門，只是今天太累，可能會在家休息。');
 await page.locator('#lookup-button').click();await page.locator('#lookup-result h3').waitFor();
 assert.equal(await draft.inputValue(),'오늘 쉬어');
 await page.locator('details[data-hint="ideas"] summary').click();
 await page.getByText('分享今天做了什麼',{exact:true}).waitFor();
 await page.locator('.message-row.assistant .word').last().click();
 await page.getByText('過去式、半語',{exact:true}).waitFor();
 await page.keyboard.press('Escape');assert.equal(await draft.inputValue(),'오늘 쉬어');
 await page.locator('#check-sentence').click();await page.getByText('正確性：正確',{exact:true}).waitFor();
 await page.locator('#close-memory').click();
 // Late failed hint must not overwrite a newer mode's fixed hints.
 await page.route('**/api/learning/actions/hints',async route=>{await new Promise(r=>setTimeout(r,350));await route.fulfill({status:502,json:{detail:'delayed failure'}});});
 await page.locator('details[data-hint="grammar"] summary').click();
 await page.locator('#mode-toggle').click();
 await page.waitForTimeout(500);assert(!(await page.locator('#grammar-hints').innerText()).includes('delayed failure'));
 await page.unroute('**/api/learning/actions/hints');await page.locator('#mode-toggle').click();
 // Close an in-flight reflection: it must not reopen or overwrite a newer view.
 await page.route('**/api/learning/actions/review',async route=>{await new Promise(r=>setTimeout(r,350));await route.continue();});
 await page.locator('.learning-menu').evaluate(el=>el.open=true);
 await page.locator('#review-session').click();await page.locator('#close-memory').click();
 await page.waitForTimeout(500);assert.equal(await page.locator('#memory-dialog').evaluate(el=>el.open),false);
 await page.unroute('**/api/learning/actions/review');
 await page.locator('#learning-history').click();await page.locator('#memory-content > button').first().click();
 assert(!(await page.locator('#memory-content').innerText()).includes('會話 ID'));
 await page.locator('#close-memory').click();
 await page.locator('#new-conversation').click();
 await page.getByText('已開始新聊天，舊對話仍保留在學習紀錄。',{exact:true}).waitFor();
 assert.equal(await page.locator('.message-row.user').count(),0);
 assert.equal(await draft.inputValue(),'오늘 쉬어');
 await page.reload();await page.locator('#chat-app').waitFor({state:'visible'});
 assert.equal(await page.locator('.message-row.user').count(),0);
 // Layout and keyboard focus on narrow screens.
 for(const width of [1440,375,320]){
  await page.setViewportSize({width,height:900});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 }
 await page.screenshot({path:'/tmp/izzna-p6-mobile.png',fullPage:true});
 await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'/tmp/izzna-p6-desktop.png',fullPage:true});
 const before=await (await page.request.get(base+'/api/learning/sessions')).json();
 await page.route('**/api/health',route=>route.fulfill({status:200,json:{status:'ok',ai_configured:false}}));
 await page.goto(base+'/izzna-Korean/index.html');
 await page.locator('.scene-card').first().waitFor();assert.equal(await page.locator('.scene-card').count(),5);
 const links=await page.locator('.scene-card').evaluateAll(nodes=>nodes.map(n=>n.href));
 for(const link of links){
  assert(link.includes('/izzna-Korean/chat.html'));
  await page.goto(link);await page.locator('#chat-app').waitFor({state:'visible'});
  await draft.fill('안녕');await page.locator('.send').click();
  assert(await page.locator('.message-row.user').count()>=1);
  await page.locator('details[data-hint="vocab"] summary').click();
  assert(await page.locator('#vocab-hints').innerText());
  await page.setViewportSize({width:375,height:812});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 }
 const after=await (await page.request.get(base+'/api/learning/sessions')).json();
 assert.deepEqual(after,before);
 assert.deepEqual(errors,[]);
 await browser.close();console.log('PASS P6: initialization, draft races, full intent, lookup, hints, analysis, stale responses, history, new session, 1440/375/320px');
})().catch(e=>{console.error(e);process.exit(1)});
