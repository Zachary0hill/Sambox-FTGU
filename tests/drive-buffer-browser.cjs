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
const draw=()=>{const V=compute(f);V.phone=window.matchMedia('(max-width: 767.98px)').matches;V.m={s:f.s,set:f.set,D:f.D,A:f.A,me:f.me};root.render(React.createElement(Studio,{V}));};
f.set=(patch)=>{Object.assign(f.s,typeof patch==='function'?patch(f.s):patch);draw();};
window.renderPage=(nav,state={})=>{Object.assign(f.s,state,{nav});draw();};
// Connect Google Drive in Workspace Settings, and Write caption in a project's Social post, on desktop and phone.
// Browser requests are blocked, the sign-in and caption calls are stubs, and data is made up.
window.calls=[];window.reply={error:'The OAuth client ID should end in .apps.googleusercontent.com.'};
f.D.integrations=[{id:'i1',provider:'drive',name:'Google Drive',status:'disconnected',config:{},sort:1},{id:'i2',provider:'buffer',name:'Buffer',status:'connected',config:{keyHint:'abcd'},sort:2}];
f.D.bufferChannels=[];f.D.bufferReadiness={project:{ready:false}};f.D.publish={project:{project_id:'project',buffer_channel_ids:[],caption:'',schedule:'queue',post_time:'09:00',youtube_title:''}};
const real=f.A;f.A=new Proxy({savePrefs:()=>{},saveWorkloadSnapshot:()=>{},
 signInIntegration:async(g,fields)=>{window.calls.push(['connect',g.provider,fields]);return window.reply;},
 writeCaption:async(r)=>{window.calls.push(['caption',r.id]);await new Promise(ok=>{window.finishCaption=ok;});f.D.publish={project:{...f.D.publish.project,caption:'Written from the brief'}};draw();},
 savePublish:async(r,patch)=>{window.calls.push(['save',patch]);f.D.publish={project:{...f.D.publish.project,...patch}};draw();},
},{get:(t,k)=>t[k]||real[k]});
window.connected=(config)=>{f.D.integrations=[{...f.D.integrations[0],status:'connected',config,last_checked_at:'2026-12-29T17:59:00Z'},f.D.integrations[1]];draw();};
window.renderPage('projects');`;
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});try{
 const css=[fs.readFileSync('app/globals.css','utf8'),...sheets].join('\n').replace(/@import[^;]+;/g,'');
 await Promise.all([1440,390].map(async width=>{
  const page=await browser.newPage({viewport:{width,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>route.abort());
  await page.clock.setFixedTime(new Date('2026-12-29T18:00:00Z'));
  await page.setContent('<!doctype html><html><head><style>'+css+'</style></head><body><div id="root"></div></body></html>');await page.addScriptTag({content:script});
  const shot=async name=>{if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,name+'-'+width+'.png'),fullPage:true});};
  const fits=async name=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),name+' fits at '+width);
  page.setDefaultTimeout(5000);
  // The state Studio.jsx sets when Google returns with a problem.
  await page.evaluate(()=>window.renderPage('workspace',{wsTab:'integ',integExpanded:'drive',integFocus:'drive',integErrors:{drive:'Google did not grant all the Drive access.'}}));
  const panel=page.getByRole('region',{name:'Google Drive connection settings'}).filter({visible:true});
  await panel.getByRole('alert').getByText('did not grant all').waitFor();
  const news=page.getByRole('button',{name:'Got it'});if(await news.count())await news.click();
  assert.equal(await panel.locator('input').count(),2,'client ID and secret only');
  assert.match(await panel.innerText(),/\/api\/integrations\/drive\/callback/);
  assert.doesNotMatch(await panel.innerText(),/never changes anything|refresh token/i);
  await panel.getByLabel('OAuth client ID').fill('wrong');await panel.getByLabel('OAuth client secret').fill('test-secret');
  await panel.getByRole('button',{name:/Connect Google Drive/}).click();
  await panel.getByRole('alert').getByText('should end in').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls),[['connect','drive',{clientId:'wrong',clientSecret:'test-secret'}]]);
  await fits('connect');await shot('drive-connect');
  await page.evaluate(()=>{window.renderPage('workspace',{integErrors:{},integDraft:{}});window.connected({account:'owner@example.test',signInEnds:'2027-01-05T18:00:00Z',keyHint:'1234'});});
  await panel.getByText('Signed in as owner@example.test').waitFor();
  await panel.getByText(/Google will end this sign-in on Jan 5/).waitFor();
  assert.ok(await panel.getByRole('button',{name:/Reconnect Google Drive/}).isVisible());assert.ok(await panel.getByRole('button',{name:/Disconnect/}).isVisible());
  await fits('connected');await shot('drive-connected');

  await page.evaluate(()=>{window.calls=[];window.renderPage('projects',{openJob:'QA-1',dSocialOpen:true});});
  const write=page.getByRole('button',{name:'Write caption'}).filter({visible:true});
  const box=page.locator('textarea[aria-label="Caption"], label:has-text("Caption") textarea').filter({visible:true}).first();
  await write.click();
  const busy=page.getByRole('button',{name:'Writing the caption…'});await busy.waitFor();assert.ok(await busy.isDisabled());
  await shot('caption-writing');
  await page.evaluate(()=>window.finishCaption());
  await page.waitForFunction(()=>[...document.querySelectorAll('textarea')].some(x=>x.value==='Written from the brief'));
  assert.equal(await write.count(),0,'a written caption is not offered a rewrite');
  await fits('caption');await shot('caption-written');
  await box.fill('Typed by hand');assert.equal(await write.count(),0);
  await box.fill('');assert.equal(await write.count(),0,'not offered until the cleared box is saved');
  await box.blur();await write.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.map(c=>c[0])),['caption','save']);
  assert.deepEqual(errors,[]);
 }));
 console.log('Drive sign-in and captions pass at 1440 and 390');
}finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
