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
const line=(n,who,x={})=>({id:who+n,editor_id:who,designer_id:who,project_id:'p'+n,job_code:'QA-0'+n,project_title:'Sample approved video '+n+' with a title long enough to wrap on a phone',approved_at:'2026-12-0'+n+'T18:00:00Z',timezone:'America/Chicago',content_type_key:'short',billing_reason:'Counted',amount_cents:0,pay_state:'unpaid',...x});
window.calls=[];window.rate=null;window.paid=false;

Object.assign(f.D.settings,{timezone:'America/Chicago'});
const real=f.A;f.A=new Proxy({savePrefs:()=>{},saveWorkloadSnapshot:()=>{},
 readEditorPayables:async()=>({lines:[line(1,'editor'),line(2,'editor',{amount_cents:1250})],months:[{editor_id:'editor',billing_month:'2026-12-01',included_units:1,retainer_cents:10000,overage_cents:1250,units:2,owed_cents:11250,paid_cents:0,on_payout_cents:0,retainer_settled:false}]}),
 readDesignerPayables:async()=>{const r=window.rate;const st=r?(window.paid?'paid':'unpaid'):'blocked';const x={amount_cents:r?r.rate:null,pay_state:st,billing_reason:r?'Counted':'Awaiting rate'};
  return {lines:[line(1,'designer',{...x,thumb_done:true}),line(2,'designer',{...x,thumb_done:false})],months:r?[{editor_id:'designer',billing_month:'2026-12-01',retainer_cents:r.fixed,rate_cents:r.rate,units:2,owed_cents:r.fixed+2*r.rate,paid_cents:window.paid?r.fixed+2*r.rate:0,on_payout_cents:0,retainer_settled:window.paid}]:[]};},
 setDesignerRate:async(a)=>{window.calls.push(['rate',a]);window.rate={rate:a.p_rate_cents,fixed:a.p_retainer_cents};return {};},
 settleDesignerPayables:async(a)=>{window.calls.push(['settle',a]);window.paid=true;return {data:'x'};},
},{get:(t,k)=>t[k]||real[k]});
window.reset=()=>{window.rate=null;window.paid=false;window.calls=[];};
window.renderPage('projects');`;
// Finance > Videos to pay, Editors and Designers, on desktop and phone. Browser requests are blocked and data is made up.
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});try{
 const css=[fs.readFileSync('app/globals.css','utf8'),...sheets].join('\n').replace(/@import[^;]+;/g,'');
 await Promise.all([1440,390].map(async width=>{
  const page=await browser.newPage({viewport:{width,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>route.abort());
  await page.clock.setFixedTime(new Date('2026-12-29T18:00:00Z'));
  await page.setContent('<!doctype html><html><head><style>'+css+'</style></head><body><div id="root"></div></body></html>');await page.addScriptTag({content:script});
  const shot=async name=>{if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,name+'-'+width+'.png'),fullPage:true});};
  const fits=async name=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),name+' fits at '+width);
  page.setDefaultTimeout(5000);
  await page.evaluate(()=>{window.reset();window.renderPage('finance',{finTab:'payables'});});
  const panel=page.locator('section[aria-label="Videos to pay"]').filter({visible:true});
  await panel.getByText('Sample approved video 1').waitFor();
  assert.equal(await panel.count(),1,'one panel');
  await page.getByRole('button',{name:'Got it'}).click(); // the What's New popup
  assert.ok(await panel.getByRole('button',{name:'Record payout'}).isVisible(),'editors can be paid');
  await fits('editors');await shot('editors');
  await panel.getByRole('button',{name:'Designers',exact:true}).click();
  await panel.getByRole('form',{name:'Rate for Audit Designer'}).waitFor();
  assert.equal(await panel.getByRole('button',{name:'Record payout'}).count(),0,'nothing to pay without a rate');
  assert.equal(await panel.getByText('Thumbnail not marked Done').count(),1,'one unfinished thumbnail flagged');
  await fits('awaiting rate');await shot('designers-awaiting');
  await panel.getByRole('button',{name:'Save rate'}).click();
  await panel.getByRole('alert').getByText('Enter an amount per thumbnail').waitFor();
  await panel.getByLabel('Per thumbnail ($)').fill('25.50');await panel.getByRole('button',{name:'Save rate'}).click();
  await panel.getByRole('button',{name:'Record payout'}).waitFor();
  assert.ok(await panel.getByRole('button',{name:'Change rate'}).isVisible(),'the rate can be corrected before a payout');
  await fits('designers');await shot('designers');
  await panel.getByRole('button',{name:'Record payout'}).click();
  await panel.getByText('Paid',{exact:true}).first().waitFor();
  await page.waitForFunction(()=>!document.querySelector('.fb-pay-bar'));
  assert.equal(await panel.getByRole('button',{name:'Change rate'}).count(),0,'the rate is fixed after a payout');
  const calls=await page.evaluate(()=>window.calls);
  assert.deepEqual(calls.map(([name,a])=>[name,a.p_rate_cents??a.p_expected_cents,a.p_month]),[['rate',2550,'2026-12-01'],['settle',5100,'2026-12-01']]);
  assert.equal(calls[1][1].p_entries.length,2);
  await shot('designers-paid');assert.deepEqual(errors,[]);
 }));
 console.log('Videos to pay: editors and designers pass at 1440 and 390');
}finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
