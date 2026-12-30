/* eslint-disable @typescript-eslint/no-require-imports -- Standalone browser verification, no app test routes. */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const modules = new Map();
const sheets = [];
function bundle(file) {
  if (modules.has(file)) return file;
  modules.set(file, '');
  // Component stylesheets go on the page, not into the script bundle.
  if (file.endsWith('.css')) { sheets.push(fs.readFileSync(file, 'utf8')); modules.set(file, 'function(){}'); return file; }
  let code = fs.readFileSync(file, 'utf8');
  if (!file.includes('node_modules')) code = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const refs = {};
  for (const match of code.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
    const name = match[1];
    if (name === 'next/image' || name === 'next/link') {
      const react = bundle(require.resolve('react'));
      modules.set(name, `function(module){module.exports={default:(p)=>load(${JSON.stringify(react)}).createElement('${name === 'next/image' ? 'img' : 'a'}',p)};}`);
      refs[name] = name; continue;
    }
    if (name === 'tus-js-client') { modules.set(name, 'function(module){module.exports={Upload:class {}};}'); refs[name]=name; continue; }

    const target = name.startsWith('@/') ? path.resolve(name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(file), name) : null;
    const resolved = target && [target, target + '.js', target + '.jsx', target + '.ts'].find(p => fs.existsSync(p) && fs.statSync(p).isFile());
    refs[name] = bundle(resolved || require.resolve(name, { paths: [path.dirname(file)] }));
  }
  modules.set(file, `function(module,exports){const require=name=>load(${JSON.stringify(refs)}[name]);${code}\n}`);
  return file;
}
const file=bundle(path.resolve('components/studio/StudioView.jsx'));
const vals=bundle(path.resolve('lib/studio/vals.js'));
const tray=bundle(path.resolve('components/studio/UploadStatus.jsx'));const queue=bundle(path.resolve('lib/studio/drive-uploads.js'));
const react=bundle(require.resolve('react'));const client=bundle(require.resolve('react-dom/client'));
const fixtureCode="function fixture(role='manager') {\n  const D={};\n  for(const k of ['statuses','types','channels','accounts','directory','rows','tasks','ideas','brands','notifications','activity','threads','members','invitations','accountMembers','metrics','budgets','deals','invoices','payouts','automations','integrations','customFields','templates','rolePerms','roleConfigs','researchRuns','automationRuns','youtube','contentEntries','statusEvents','workloadSnaps','inbox','viewStates'])D[k]=[];\n  Object.assign(D,{ws:{id:'ws',name:'Studio'},settings:{},people:{},comments:{},assets:{},previews:{},banners:{},profileEmail:{},portalDetail:{},checklist:{},seen:{},buffer:{channels:[],posts:[]},publish:{},bufferPubs:{},nameOf:()=>'',authorLabel:()=>'',assistant:{enabled:false}});\n  D.statuses=[{id:'status',label:'Scripting',stage:'in_production',color_token:'gray',sort:1}];\n  D.types=[{id:'type',label:'YouTube Video',color_token:'blue'}];\n  const me={id:'user',name:'Tester',email:'test@example.test',dbRole:role==='admin'?'super_admin':role,uiRole:role,accounts:[],perms:new Set(['projects:view','projects:create','projects:edit','ideas:view','ideas:create','ideas:edit','ideas:approve','brands:view','brands:edit','clients:view','clients:create','clients:edit']),prefs:{}};\n  const s={role,nav:'projects',panel:true,theme:'light',view:'table',person:'All',ftype:{},fchannel:{},fstatus:{},sort:'default',hidden:{},groupBy:'stage',closed:{},q:'',menu:'',added:{}};\n  return {D,me,s,A:new Proxy({},{get:()=>()=>{}}),set:()=>{},now:new Date('2026-11-05T12:00:00Z')};\n}\n";
const script=`const process={env:{NODE_ENV:'production'}};const mods={${[...modules].map(([id,fn])=>JSON.stringify(id)+':'+fn).join(',')}};const cache={};function load(id){if(!cache[id]){cache[id]={exports:{}};mods[id](cache[id],cache[id].exports);}return cache[id].exports;}
const React=load(${JSON.stringify(react)});const root=load(${JSON.stringify(client)}).createRoot(document.getElementById('root'));const Studio=load(${JSON.stringify(file)}).default;const compute=load(${JSON.stringify(vals)}).computeVals;
${fixtureCode}
window.requests=[];window.fetch=async(url,options={})=>{window.requests.push([url,options.method||'GET']);return {ok:true,json:async()=>({workers:[],counts:{},connections:[],automations:[],runs:[],rules:[],providers:[],usage:[],rows:[]})};};
const f=fixture('admin');
f.D.directory=[{id:'editor',name:'Audit Editor',full_name:'Audit Editor',role:'editor',status:'active',color_index:0},{id:'designer',name:'Audit Designer',full_name:'Audit Designer',role:'designer',status:'active',color_index:1}];
f.D.members=f.D.directory.map(p=>({user_id:p.id,workspace_id:'ws',role:p.role,status:'active',person:p}));
f.D.people=Object.fromEntries(f.D.directory.map(p=>[p.id,p]));
f.D.rows=[{id:'project',job:'QA-1',title:'Populated mobile layout audit project',status:'Scripting',statusId:'status',g:'prod',type:'YouTube Video',editor:'Audit Editor',editorId:'editor',editStatus:'Editing',designer:'Audit Designer',designerId:'designer',thumb:'In Design',film:'Nov 5',pub:'Nov 7',editDue:'Nov 5',thumbDue:'Nov 6',iso:{film:'2026-11-05',pub:'2026-11-07',editDue:'2026-11-05',thumbDue:'2026-11-06'},cf:{}}];
f.D.rolePerms=['manager','editor','designer','sponsor','client'].flatMap(role=>['projects','ideas','brands','comments'].flatMap(resource=>['view','edit'].map(action=>({role,resource,action,allowed:true}))));
f.D.channels=[{id:'channel',name:'Audit Channel'}];f.D.brands=[{id:'brand',name:'Audit Channel',color:'#EC1289',channel_id:'channel'}];
f.D.ideas=['Inbox','Research','Ready','Approved','Inbox','Ready'].map((status,n)=>({id:'idea'+n,title:'Sample idea '+(n+1)+' with a title long enough to wrap onto a second line',titleOptions:[],brand:'Audit Channel',brandId:'brand',type:'Idea',stage:status,status,by:'Tester',byId:'user',date:'Nov 5',hook:n%2?'':'How this shop prints shirts',body:[],tags:['sample'],refs:[],findings:[],at:'2026-11-05T12:00:00Z',updatedAt:'2026-11-05T12:00:00Z',format:'',pillar:'',audience:'',promise:'',platforms:[],ice:[n%2?8:null,n%2?7:null,n%2?9:null],priority:3,effort:'',ownerId:'user',owner:'Tester',window:'',sponsorId:'',source:n%2?'ai':'manual',boardColumnId:'',parkedAt:'',boardRank:n,researchRunId:'',projectId:'',converted:[],script:null,coverMode:'hook',coverPath:'',coverUrl:'',coverThumb:'',focal:[50,50],highlight:'#FFE14D',hookPos:'bottom',comments:[],hist:[]}));
f.A.saveWorkloadSnapshot=()=>{};f.A.savePrefs=()=>{};
// Studio.jsx passes the phone screens their section state the same way.
const Tray=load(${JSON.stringify(tray)}).default;const draw=()=>{const V=compute(f);V.phone=window.matchMedia('(max-width: 767.98px)').matches;V.m={s:f.s,set:f.set,D:f.D,A:f.A,me:f.me};root.render(React.createElement(React.Fragment,null,React.createElement(Studio,{V}),React.createElement(Tray)));};
f.set=(patch)=>{Object.assign(f.s,typeof patch==='function'?patch(f.s):patch);draw();};
window.renderPage=(nav,state={})=>{Object.assign(f.s,state,{nav});draw();};
// Footage dropped on a project's card or window, on desktop and phone. Uploads are stand-ins and data is made up.
const queue=load(${JSON.stringify(queue)});
f.D.integrations=[{id:'i1',provider:'drive',name:'Google Drive',status:'connected',config:{},sort:1}];
window.calls=[];window.connected=true;window.moving=[];
window.fetch=async(url,init)=>{const body=init.body&&typeof init.body==='string'?JSON.parse(init.body):{};window.calls.push(body.to+':'+body.name);
 return window.connected?{ok:true,status:200,json:async()=>({sessionUrl:'session',folder:{id:'f',url:'https://drive.google.com/drive/folders/f'}})}:{ok:false,status:409,json:async()=>({error:'Google Drive is not connected yet. A Super Admin can connect it in Workspace Settings → Integrations.',code:'not_connected'})};};
window.XMLHttpRequest=class{constructor(){this.upload={};}open(){}setRequestHeader(){}abort(){this.onabort();}send(b){this.upload.onprogress({loaded:b.size/2});window.moving.push(()=>{this.status=200;this.onload();});}};
const real=f.A;f.A=new Proxy({savePrefs:()=>{},saveWorkloadSnapshot:()=>{},
 uploadFiles:(r,kind,files)=>{window.calls.push('files:'+files.map(x=>x.name).join(','));},
 uploadFootage:(r,files,to,can)=>{queue.addFootage({projectId:r.id,to,label:r.job+' · '+r.title,files,useFiles:can?(list)=>{f.A.uploadFiles(r,'other',list);}:null});},
 dropOnProject:async(r,reading,can,finished)=>{const d=await reading;if(d.footage.length)f.A.uploadFootage(r,d.footage,finished?'final':'footage',can);if(d.other.length)f.A.uploadFiles(r,'other',d.other);},
 pickFiles:(accept,many,then)=>then([new File(['x'.repeat(2e6)],'Broll.MOV',{type:'video/quicktime'})]),
 setField:(r,k,v)=>{window.calls.push('set:'+r.job+':'+k+'='+v);},toast:(t)=>{window.calls.push('toast:'+t);},setIdeaCover:(i,file)=>{window.calls.push('cover:'+file.name);},
 ideaHistory:()=>[],loadPreviews:()=>{},filmIdea:async(i,files,choice)=>{window.calls.push('film:'+i.id+':'+choice.status+':'+(choice.type||'format'));const r={id:'made',job:'QA-7',title:i.title};f.A.uploadFootage(r,files,'footage',true);return {r,covers:0};},
},{get:(t,k)=>t[k]||real[k]});
// Ideas > To film: one approved idea and two new projects that carry an approved idea's script.
window.films=()=>{f.D.statuses=[...f.D.statuses,{id:'edit',label:'Editing',stage:'post_production',color_token:'blue',sort:3}];
 const say=n=>({beats:[{time:'0:00',label:'Hook',text:'This printer paid for itself in '+n+' weeks. Here is the math nobody shows you.'},{time:'0:08',label:'The numbers',text:'Forty shirts a day, eleven dollars a shirt.\\n\\nThat is the whole machine, covered, before your second reorder lands on the dock.'},{time:'0:24',label:'Call to action',text:'Comment PRINT and we will send you the spreadsheet.'}]});
 const made=(id,job,title,n,over)=>({...f.D.rows[0],id,job,title,ideaPackage:{brand:'Audit Channel',hook:'Paid off in '+n+' weeks',script:say(n)},driveFolderId:null,driveUrl:'',...over});
 f.D.rows=[...f.D.rows,made('film1','QA-2','What a DTF printer earns in its first month',5,{film:'Nov 12'}),made('film2','QA-3','Three mistakes that ruin a transfer',9,{film:''})];
 f.D.ideas=f.D.ideas.map(i=>i.id==='idea3'?{...i,title:'Why shops quit screen printing',script:say(3)}:i);draw();};
window.link=()=>{f.D.rows=f.D.rows.map(r=>({...r,driveFolderId:'f',driveUrl:'https://drive.google.com/drive/folders/f'}));draw();};
window.role=(dbRole,perms)=>{f.me.dbRole=dbRole;f.me.perms=new Set(perms);draw();};
// A real drag event with files in it.
window.drag=(type,el,names)=>{const dt=new DataTransfer();for(const n of names)dt.items.add(new File(['x'.repeat(2e6)],n,{type:n.endsWith('.pdf')?'application/pdf':n.endsWith('.png')?'image/png':'video/quicktime'}));
 const e=new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt});el.dispatchEvent(e);return e.defaultPrevented;};
window.renderPage('projects',{view:'kanban'});`;
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});try{
 const css=[fs.readFileSync('app/globals.css','utf8'),...sheets].join('\n').replace(/@import[^;]+;/g,'');
 await Promise.all([1440,390].map(async width=>{
  const page=await browser.newPage({viewport:{width,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>route.abort());
  await page.clock.setFixedTime(new Date('2026-12-29T18:00:00Z'));
  await page.setContent('<!doctype html><html><head><style>'+css+'</style></head><body><div id="root"></div></body></html>');await page.addScriptTag({content:script});
  const shot=async name=>{if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,name+'-'+width+'.png'),fullPage:true});};
  const fits=async name=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),name+' fits at '+width);
  page.setDefaultTimeout(5000);
  const news=page.getByRole('button',{name:'Got it'});if(await news.count())await news.click();
  const tray=page.getByRole('complementary',{name:'File uploads'});
  const finish=()=>page.evaluate(async()=>{for(let i=0;i<40;i++){while(window.moving.length)window.moving.shift()();await new Promise(ok=>setTimeout(ok,10));}});
  if(width>768){
   const card=page.locator('article.fb-pcard').first();await card.waitFor();
   assert.ok(await card.evaluate(el=>window.drag('dragover',el,['A.MOV'])));await card.getByText('Drop footage for Google Drive').waitFor();await shot('drive-drop-card');
   await card.evaluate(el=>window.drag('drop',el,['A.MOV','B.MOV','C.MOV','D.MOV','brief.pdf']));
   await tray.getByText('0 of 4 clips saved to Drive').waitFor();await tray.getByText('1 clip waiting').waitFor();await tray.getByText(/Keep this tab open.*Google Drive’s storage/).waitFor();
   assert.ok(await card.getByRole('progressbar',{name:'Footage upload'}).isVisible());assert.equal(await card.getByText('Drop footage for Google Drive').count(),0);
   await shot('drive-uploading');await finish();await tray.getByText('4 clips in Drive').waitFor();
   assert.deepEqual((await page.evaluate(()=>window.calls)).sort(),['files:brief.pdf','footage:A.MOV','footage:B.MOV','footage:C.MOV','footage:D.MOV']);
   await tray.getByRole('button',{name:'Dismiss'}).click();assert.equal(await tray.count(),0);
   assert.ok(await page.evaluate(()=>window.drag('drop',document.body,['A.MOV'])),'a missed drop does not leave the app');
  }
  await page.evaluate(()=>{window.calls=[];window.renderPage('projects',{openJob:'QA-1',dTab:'assets'});});
  const dialog=page.getByRole('dialog').filter({hasText:'Footage in Google Drive'}).first();await dialog.waitFor();
  await dialog.getByText(/The first one goes to the Drive folder with QA-1 in its name, or makes one/).waitFor();await fits('footage');await shot('drive-window-empty');
  await page.evaluate(()=>window.link());await dialog.getByText(/Buffer drafts only use that one/).waitFor();
  assert.equal(await dialog.getByRole('link',{name:'Open Drive folder'}).getAttribute('href'),'https://drive.google.com/drive/folders/f');
  // The finished video has its own button, and its own side of the window while files are dragged over it.
  await dialog.getByRole('button',{name:'Add finished video'}).click();await tray.getByText(/Finished video/).waitFor();await tray.getByText('0 of 1 finished video saved to Drive').waitFor();
  await finish();await tray.getByRole('button',{name:'Dismiss'}).click();
  await dialog.evaluate(el=>window.drag('dragover',el,['Cut.mp4']));const side=page.locator('[data-drop="final"]');await side.waitFor();
  await side.evaluate(el=>window.drag('dragover',el,['Cut.mp4']));await page.locator('[data-drop="final"][data-on]').waitFor();await shot('drive-window-drag');
  await side.evaluate(el=>window.drag('drop',el,['Cut.mp4']));await side.waitFor({state:'detached'});
  await tray.getByText('0 of 1 finished video saved to Drive').waitFor();assert.deepEqual((await page.evaluate(()=>window.calls)).filter(c=>/^final/.test(c)),['final:Broll.MOV','final:Cut.mp4']);
  await finish();await tray.getByRole('button',{name:'Dismiss'}).click();
  await dialog.getByRole('button',{name:'Add shared B-roll'}).click();await tray.getByText(/Shared B-roll/).waitFor();
  assert.ok((await tray.boundingBox()).width<=width);await fits('uploading');await shot('drive-window-uploading');await finish();
  await tray.getByRole('button',{name:'Dismiss'}).click();
  // Not connected: say so once, and offer Files.
  await page.evaluate(()=>{window.connected=false;window.calls=[];});
  await dialog.evaluate(el=>window.drag('drop',el,['E.MOV','F.MOV']));
  await tray.getByRole('alert').getByText(/not connected yet/).waitFor();await shot('drive-not-connected');
  await tray.getByRole('button',{name:'Save to Files instead'}).click();
  assert.equal(await page.evaluate(()=>window.calls.at(-1)),'files:E.MOV,F.MOV');await tray.waitFor({state:'detached'});
  // Without project edit rights the folder opens but takes no footage; drops still go to Files.
  await page.evaluate(()=>{window.calls=[];window.role('editor',['assets:create','assets:view']);});
  await dialog.getByRole('link',{name:'Open Drive folder'}).waitFor();await dialog.getByRole('button',{name:'Add footage'}).waitFor({state:'detached'});
  await dialog.evaluate(el=>window.drag('drop',el,['G.MOV']));assert.deepEqual(await page.evaluate(()=>window.calls),['files:G.MOV']);
  // Ideas > To film: the list, a script to read on set, and footage that sends each one to editing.
  await page.evaluate(()=>{window.connected=true;window.calls=[];window.role('super_admin',['assets:create','projects:edit']);window.films();window.renderPage('ideas',{openJob:'',iLayout:'board'});});
  if(width<768)await page.getByRole('combobox',{name:'Stage'}).selectOption({label:'To film · 3'});
  else await page.getByRole('group',{name:'Layout'}).getByRole('button',{name:'To film'}).click();
  const list=page.getByRole('region',{name:'To film'});await list.getByRole('heading',{name:'What a DTF printer earns in its first month'}).waitFor();
  assert.deepEqual(await list.getByRole('heading').allTextContents(),['What a DTF printer earns in its first month','Three mistakes that ruin a transfer','Why shops quit screen printing']);
  await list.getByText('Audit Channel · QA-2 · Films Nov 12').waitFor();await fits('to film');await shot('film-list');
  await list.getByRole('button',{name:'Read script: What a DTF printer earns in its first month'}).click();
  const reader=page.locator('dialog.film-reader');await reader.getByText('Forty shirts a day',{exact:false}).waitFor();
  const px=()=>reader.locator('.film-script').evaluate(el=>parseFloat(getComputedStyle(el).fontSize));const was=await px();
  await reader.getByRole('button',{name:'Larger text'}).click();assert.ok(await px()>was);await shot('film-script');
  assert.ok(await reader.locator('.film-script h3').nth(1).evaluate(el=>parseFloat(getComputedStyle(el).marginTop)>10));const box=await reader.boundingBox();if(width<768)assert.deepEqual([box.x,box.y,box.width,box.height],[0,0,width,900]);
  assert.ok(await reader.evaluate(el=>[...el.querySelectorAll('button')].every(b=>b.offsetHeight>=44)));
  await reader.getByRole('button',{name:'Next'}).click();await reader.getByRole('heading',{name:'Three mistakes that ruin a transfer'}).waitFor();
  await reader.getByRole('button',{name:'Add footage'}).click();await reader.waitFor({state:'detached'});await tray.getByText('0 of 1 clip saved to Drive').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls),['footage:Broll.MOV','set:QA-3:status=Editing']);await finish();await tray.getByRole('button',{name:'Dismiss'}).click();
  // An idea asks for the content type first.
  await page.evaluate(()=>{window.calls=[];});await list.getByRole('button',{name:'Add footage: Why shops quit screen printing'}).click();
  const ask=page.getByRole('dialog',{name:'Add footage'});await ask.getByText(/in Editing and uploads 1 clip to its Google Drive folder/).waitFor();const at=await ask.boundingBox();assert.ok(at.x>=0&&at.x+at.width<=width,'the dialog fits at '+width);await shot('film-idea');
  assert.ok(await ask.getByRole('button',{name:'Create project and upload'}).isDisabled());await ask.getByLabel('Content type').selectOption('type');
  await ask.getByRole('button',{name:'Create project and upload'}).click();await ask.waitFor({state:'detached'});await tray.getByText(/QA-7/).waitFor();
  assert.equal((await page.evaluate(()=>window.calls))[0],'film:idea3:edit:type');await finish();await tray.getByRole('button',{name:'Dismiss'}).click();
  if(width>768){
   // On the board: a card takes footage, and the idea window tells footage from a cover image.
   await page.getByRole('group',{name:'Layout'}).getByRole('button',{name:'Board'}).click();const idea=page.locator('[data-card-id="idea0"]');await idea.waitFor();
   assert.ok(await idea.evaluate(el=>window.drag('dragover',el,['A.MOV'])));await idea.getByText('Drop footage to send it to editing').waitFor();await shot('film-card-drop');
   await idea.evaluate(el=>window.drag('drop',el,['A.MOV','B.MOV']));await ask.getByText(/uploads 2 clips/).waitFor();await ask.getByRole('button',{name:'Close'}).click();await ask.waitFor({state:'detached'});
   await page.evaluate(()=>{window.calls=[];window.renderPage('ideas',{ideaOpen:'idea0'});});const win=page.locator('.ir-dlg');await win.waitFor();
   await win.evaluate(el=>window.drag('dragenter',el,['cover.png']));await win.getByText(/Drop to (add a|replace the) cover/).waitFor();await win.evaluate(el=>window.drag('drop',el,['cover.png']));
   await page.waitForFunction(()=>window.calls.includes('cover:cover.png'));
   await win.evaluate(el=>window.drag('dragenter',el,['A.MOV']));await win.getByText('Drop footage to send it to editing').waitFor();await win.evaluate(el=>window.drag('drop',el,['A.MOV']));
   await ask.getByText(/uploads 1 clip/).waitFor();await win.waitFor({state:'detached'});
  }
  assert.deepEqual(errors,[]);
 }));
 console.log('Footage, finished video and To film pass at 1440 and 390');
}finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
