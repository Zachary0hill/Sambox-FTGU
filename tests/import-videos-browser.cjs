/* eslint-disable @typescript-eslint/no-require-imports -- Standalone browser verification, no app test routes. */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const modules = new Map();
// App files import without extensions and through the @/ alias.
function resolve(name, dir) {
  if (!/^(\.|@\/)/.test(name)) return require.resolve(name, { paths: [dir] });
  const base = name.startsWith('@/') ? path.resolve(name.slice(2)) : path.resolve(dir, name);
  return ['', '.js', '.jsx', '.ts', '.tsx'].map(ext => base + ext).find(f => fs.existsSync(f) && fs.statSync(f).isFile());
}
function bundle(file) {
  if (modules.has(file)) return file;
  modules.set(file, '');
  let code = fs.readFileSync(file, 'utf8');
  if (!file.includes('node_modules')) code = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const refs = {};
  for (const match of code.matchAll(/require\(['"]([^'"]+)['"]\)/g)) refs[match[1]] = bundle(resolve(match[1], path.dirname(file)));
  modules.set(file, `function(module,exports){const require=name=>load(${JSON.stringify(refs)}[name]);${code}\n}`);
  return file;
}
const file = bundle(path.resolve('components/studio/ImportVideos.jsx'));
const queue = bundle(path.resolve('lib/studio/drive-uploads.js'));
const theme = fs.readFileSync('app/auth/ui.tsx', 'utf8').match(/TOKENS = '([^']+)'/)[1];
const react = bundle(require.resolve('react'));
const client = bundle(require.resolve('react-dom/client'));
const script = `const process={env:{NODE_ENV:'production'}};const mods={${[...modules].map(([id,fn])=>JSON.stringify(id)+':'+fn).join(',')}};const cache={};function load(id){if(!cache[id]){cache[id]={exports:{}};mods[id](cache[id],cache[id].exports);}return cache[id].exports;}
const React=load(${JSON.stringify(react)});const root=load(${JSON.stringify(client)}).createRoot(document.getElementById('root'));const Import=load(${JSON.stringify(file)}).default;
window.saves=[];window.fail=null;window.assigned=[];
// Dropped clips: uploads are stand-ins that wait for window.finish().
const queue=load(${JSON.stringify(queue)});window.drive=true;window.moving=[];window.sent=[];
window.fetch=async(url,init)=>window.drive?{ok:true,status:200,json:async()=>({sessionUrl:'s',folder:{id:'f',url:'https://drive.google.com/drive/folders/f'}})}:{ok:false,status:409,json:async()=>({code:'not_connected',error:'Google Drive is not connected yet. A Super Admin can connect it in Workspace Settings → Integrations.'})};
window.XMLHttpRequest=class{constructor(){this.upload={};}open(){}setRequestHeader(){}abort(){}send(b){this.upload.onprogress({loaded:b.size/2});window.moving.push(()=>{this.status=200;this.onload();});}};
window.finish=async()=>{for(let i=0;i<40;i++){while(window.moving.length)window.moving.shift()();await new Promise(ok=>setTimeout(ok,5));}};
const send=window.send=(id,files)=>{window.sent.push(id+':'+files.map(f=>f.name));queue.addFootage({projectId:id,label:id,files,useFiles:list=>{window.sent.push('files:'+id);}});};
window.dropFiles=(el,files)=>{const dt=new DataTransfer();for(const [n,t] of files)dt.items.add(new File(['x'.repeat(1e6)],n,{type:t}));for(const type of ['dragover','drop'])el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt}));};
// The app's own finish screen: the same dialog, given the projects that were made.
let editor='';
window.finishScreen=(rows,extra={})=>{const props={made:rows.map((r,i)=>({id:'p'+i,title:r.title,job:'POD-S2612-'+(i+10),editor,url:'',drop:async dt=>send('p'+i,(await queue.readDrop(dt)).footage),pick:()=>{}})),doc:{made:[],status:'Editing'},
 assign:async id=>{window.assigned.push(id);if(window.fail)throw window.fail;editor='Ed Itor';window.finishScreen(rows,extra);},...extra};window.last_(props);};
window.closes=0;
let base;window.last_=props=>root.render(React.createElement(Import,{...base,...props}));
window.open_=props=>root.render(React.createElement(Import,base={key:Math.random(),doc:{text:'',filename:''},today:'2026-12-10',weekStart:0,channels:[{id:'pod',name:'POD HUT'},{id:'jxs',name:'JohnXSantos'}],
types:[{id:'short',key:'shortform',label:'Shortform'},{id:'yt',key:'youtube_video',label:'YouTube Video'}],statuses:[{id:'edit',label:'Editing'},{id:'script',label:'Scripting'}],editors:[{id:'ed',name:'Ed Itor'}],canAssign:true,canAddFootage:true,
onBoard:{studiotour:'POD-S2612-01'},close:()=>{window.closes++;root.render(null);},save:async(rows,batch)=>{window.saves.push({rows,batch});if(window.fail)throw window.fail;root.render(null);},...props}));window.open_();`;
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const shot = async name => { if (process.env.IMPORT_SCREENSHOT) await page.screenshot({ path: process.env.IMPORT_SCREENSHOT + '-' + name + '.png' }); };
    const fits = () => page.evaluate(() => { const d = document.querySelector('dialog'); return d.scrollWidth <= d.clientWidth; });
    await page.setContent('<html><head><style>' + fs.readFileSync('app/globals.css', 'utf8') + '</style></head><body style="' + theme + '"><div id="root"></div></body></html>');
    await page.addScriptTag({ content: script });

    // John's example: titles, one channel and type, all due five days out.
    const create = n => page.getByRole('button', { name: `Create ${n} project${n === 1 ? '' : 's'}` });
    await page.getByLabel('Video titles, one per line').fill('Man to man\nStudio tour\nZip ups\nHow we print');
    await shot('paste');
    await page.getByRole('button', { name: 'Review videos' }).click();
    assert.equal(await page.getByLabel('Import video 2', { exact: true }).isChecked(), false, 'a title already on the board starts unchecked');
    await page.getByText('Already on the board as POD-S2612-01. Check it to add it again.').waitFor();
    assert.equal(await create(3).isDisabled(), true);
    await page.getByLabel('Channel', { exact: true }).selectOption('pod');
    await page.getByLabel('Content type', { exact: true }).selectOption('short');
    assert.equal(await page.getByLabel('Status', { exact: true }).inputValue(), 'edit');
    await page.getByRole('button', { name: 'In 5 days' }).click();
    await page.getByLabel('Editor', { exact: true }).selectOption('ed');
    await page.getByLabel('Content type 3', { exact: true }).selectOption('yt');
    assert.equal(await fits(), true);
    await shot('review');
    // The calendar opens over the dialog, and a row can have its own deadline.
    // The row sits under the sticky footer until scrolled; a scroll while it is open closes it.
    await page.locator('#vid-due-3').evaluate(el => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(100);
    await page.locator('#vid-due-3').click();
    await shot('calendar');
    await page.locator('[data-day="2026-12-18"]').click();

    // Enter in a title does not create anything; an error from the database keeps the form editable.
    await page.getByLabel('Title 1', { exact: true }).press('Enter');
    assert.equal(await page.evaluate(() => window.saves.length), 0);
    await page.evaluate(() => { window.fail = { code: 'P0001', message: 'Choose an active editor' }; });
    await create(3).click();
    await page.getByRole('alert').getByText('Choose an active editor').waitFor();
    assert.equal(await page.getByLabel('Title 1', { exact: true }).isDisabled(), false);

    // A lost answer locks the list, so the retry sends exactly the same rows.
    await page.evaluate(() => { window.fail = new TypeError('Failed to fetch'); });
    await create(3).click();
    await page.getByText(/could not be confirmed/).waitFor();
    assert.equal(await page.getByLabel('Title 1', { exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Back' }).count(), 0);
    await page.evaluate(() => { window.fail = null; });
    await page.getByRole('button', { name: 'Retry import' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const saves = await page.evaluate(() => window.saves);
    assert.equal(saves.length, 3);
    assert.deepEqual(saves[2], saves[1]);
    assert.deepEqual(saves[2].rows.map(r => [r.title, r.type, r.due]), [['Man to man', '', ''], ['Zip ups', 'yt', ''], ['How we print', '', '2026-12-18']]);
    assert.deepEqual(saves[2].batch, { channel: 'pod', type: 'short', due: '2026-12-15', editor: 'ed', status: 'edit' });

    // Phone width: an uploaded CSV with an unknown client, and no permission to assign.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.open_({ canAssign: false }));
    await page.getByLabel('Or add a list or video files').setInputFiles({ name: 'shoot.csv', mimeType: 'text/csv', buffer: Buffer.from('Title,Description,Type,Client,Deadline\nOne,Film notes,Short,Acme,2026-12-15\nTwo,,Vlog,POD HUT,') });
    await page.getByText('shoot.csv').waitFor();
    await page.getByRole('button', { name: 'Review videos' }).click();
    await page.getByText('Choose a channel: “Acme” was not found.').waitFor();
    await page.getByText(/“Vlog” is not one of your content types/).waitFor();
    assert.equal(await page.getByLabel('Editor', { exact: true }).count(), 0);
    assert.equal(await page.getByText('Edit deadline (optional)').count(), 0);
    assert.equal(await fits(), true);
    await shot('phone');
    await page.getByLabel('Content type', { exact: true }).selectOption('short');
    await page.getByLabel('Channel 1', { exact: true }).selectOption('jxs');
    await create(2).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const last = await page.evaluate(() => window.saves.at(-1));
    assert.deepEqual(last.rows.map(r => [r.title, r.brief, r.channel, r.due]), [['One', 'Film notes', 'jxs', ''], ['Two', '', 'pod', '']]);
    assert.equal(last.batch.due, '');

    // The count under the box, repeats within the list, select all, add and remove.
    await page.evaluate(() => window.open_());
    const box = page.getByLabel('Video titles, one per line');
    await box.fill('Zip ups\nHoodie drop\nzip-ups');
    await page.getByText('3 videos found, one project each.').waitFor();
    await box.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter');
    assert.equal(await page.getByLabel('Import video 3', { exact: true }).isChecked(), false, 'a repeat in the list starts unchecked');
    await page.getByText('Same title as video 1 in this list. Check it to add both.').waitFor();
    await page.getByLabel('Select all', { exact: true }).check();
    assert.equal(await page.getByLabel('Import video 3', { exact: true }).isChecked(), true);
    await page.getByRole('button', { name: 'Leave out duplicates' }).click();
    assert.equal(await page.getByLabel('Import video 3', { exact: true }).isChecked(), false);
    await page.getByRole('button', { name: 'Remove video 2' }).click();
    assert.equal(await page.getByLabel('Title 2', { exact: true }).inputValue(), 'zip-ups');
    await page.getByRole('button', { name: '+ Add a video' }).click();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Title 3', 'the new row takes focus');
    await page.getByText('Add a title.').waitFor();
    await page.keyboard.type('Behind the scenes');
    await page.getByLabel('Channel', { exact: true }).selectOption('pod');
    await page.getByLabel('Content type', { exact: true }).selectOption('short');
    await shot('tools');
    page.once('dialog', d => d.dismiss());
    await page.getByRole('button', { name: 'Back' }).click();
    assert.equal(await page.getByLabel('Title 1', { exact: true }).count(), 1, 'going back after edits asks first');
    await create(2).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.deepEqual((await page.evaluate(() => window.saves.at(-1))).rows.map(r => r.title), ['Zip ups', 'Behind the scenes']);
    // A spreadsheet paste without its header row is caught before review.
    await page.evaluate(() => window.open_());
    await box.fill('One\tNotes\nTwo\tNotes');
    await shot('noheader');
    await page.getByText(/Copy the header row too/).waitFor({ timeout: 3000 });
    assert.equal(await page.getByRole('button', { name: 'Review videos' }).isDisabled(), true);

    // Video files become one row each; an extra file is left out and said so.
    await page.evaluate(() => { window.fail = null; window.open_({ save: async (rows, batch) => { window.saves.push({ rows, batch }); rows.forEach((r, i) => window.send('p' + i, [r.clip])); window.finishScreen(rows); } }); });
    const dropOn = (selector, files) => page.locator(selector).first().evaluate((el, files) => window.dropFiles(el, files), files);
    await dropOn('.vid-import', [['man_to_man.mov', 'video/quicktime'], ['Zip ups.mp4', 'video/mp4'], ['IMG_0412.MOV', 'video/quicktime'], ['notes.pdf', 'application/pdf']]);
    await page.getByText('1 other file was left out.').waitFor();
    assert.deepEqual(await page.locator('.vid-title').evaluateAll(x => x.map(i => i.value)), ['Man to man', 'Zip ups', 'IMG_0412']);
    await page.getByText(/Named after the file/).waitFor();
    await page.getByText(/^3 clips \(3 MB\) will upload to Google Drive/).waitFor();
    await dropOn('.vid-import', [['Studio day.mov', 'video/quicktime']]);
    await page.getByLabel('Title 4', { exact: true }).waitFor();
    await page.getByLabel('Title 3', { exact: true }).fill('Behind the press');
    await page.getByText('Add a description or script').first().click();
    await page.getByLabel('Script 1', { exact: true }).fill('Which one would you wear?');
    await page.getByLabel('Channel', { exact: true }).selectOption('pod');
    await page.getByLabel('Content type', { exact: true }).selectOption('short');
    assert.equal(await fits(), true); await shot('clips');
    await create(4).click();
    await page.getByText('4 projects created in Editing.').waitFor();
    await page.getByText('Drop footage on each, or assign an editor to all.').waitFor();
    assert.deepEqual(await page.evaluate(() => [window.sent, window.saves.at(-1).rows[0].script]), [['p0:man_to_man.mov', 'p1:Zip ups.mp4', 'p2:IMG_0412.MOV', 'p3:Studio day.mov'], 'Which one would you wear?']);
    await page.getByText(/Clips keep uploading after you close this/).waitFor();
    assert.equal(await page.getByRole('progressbar', { name: 'Footage upload' }).count(), 4);
    await shot('made');
    await page.evaluate(() => window.finish());
    await page.getByText('1 clip in Drive').nth(3).waitFor();
    // Assigning everyone: a refusal is said, then it works and the choice goes away.
    await page.getByLabel('Editor for all').selectOption('ed');
    await page.evaluate(() => { window.fail = new Error('Choose an active editor'); });
    await page.getByRole('button', { name: 'Assign to all 4' }).click();
    await page.getByRole('alert').getByText('Choose an active editor').waitFor();
    await page.evaluate(() => { window.fail = null; });
    await page.getByRole('button', { name: 'Assign to all 4' }).click();
    await page.getByLabel('Editor for all').waitFor({ state: 'detached' });
    await page.getByText('Drop footage on each.', { exact: true }).waitFor();
    // Drive refuses every project for the same reason: said once, with one set of buttons.
    await page.evaluate(() => { window.drive = false; window.sent = []; });
    await dropOn('.vid-made li:nth-child(1)', [['More.mov', 'video/quicktime']]); await dropOn('.vid-made li:nth-child(2)', [['Extra.mov', 'video/quicktime']]);
    await page.getByText('2 clips did not upload').waitFor();
    assert.equal(await page.getByText(/not connected yet/).count(), 1);
    await page.setViewportSize({ width: 390, height: 844 }); assert.equal(await fits(), true); await shot('made-phone');
    await page.getByRole('button', { name: 'Save to Files instead' }).click();
    await page.getByText('2 clips did not upload').waitFor({ state: 'detached' });
    assert.deepEqual((await page.evaluate(() => window.sent)).slice(2), ['files:p0', 'files:p1']);
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    // Without access to footage, only the names are used.
    await page.evaluate(() => window.open_({ canAddFootage: false }));
    await dropOn('.vid-import', [['One.mov', 'video/quicktime']]);
    await page.getByText(/only the file names were used/).waitFor(); assert.equal(await page.getByText(/will upload to Google Drive/).count(), 0);

    // Text carried over from the Ideas import; closing asks first.
    await page.evaluate(() => window.open_({ doc: { text: 'Carried over', filename: '' } }));
    assert.equal(await page.getByLabel('Video titles, one per line').inputValue(), 'Carried over');
    page.once('dialog', d => d.dismiss());
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.closes), 1, 'only the finish screen has closed');
    // A long list scrolls under the footer; its date fields never cover the button.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByLabel('Video titles, one per line').fill(Array.from({ length: 30 }, (_, i) => 'Short ' + (i + 1)).join('\n'));
    await page.getByRole('button', { name: 'Review videos' }).click();
    for (const top of [0, 20, 45, 70, 95]) assert.equal(await page.evaluate(top => {
      document.querySelector('dialog').scrollTop = top;
      const b = document.querySelector('.vid-go').getBoundingClientRect();
      return [0.1, 0.5, 0.9].every(x => [0.1, 0.5, 0.9].every(y => document.elementFromPoint(b.left + b.width * x, b.top + b.height * y).closest('.vid-go')));
    }, top), true, 'the button is clear at scroll ' + top);
    assert.equal(await page.getByText('Choose a channel.', { exact: true }).count(), 1, 'a missing batch choice is said once');
    await shot('long');
    assert.deepEqual(errors, []);
    console.log('PASS: video files, scripts, finish screen, paste, batch settings, row override, duplicate warning, database error, lost-answer retry, CSV upload, permissions, phone fit, discard prompt, live count, list repeats, select all, add and remove rows, shortcut, no browser errors.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
