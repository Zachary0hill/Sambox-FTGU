/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loader, fixture } = require('./planning-workflow.test.cjs');
const compute = loader()('lib/studio/vals.js').computeVals;

test('project selection follows project permissions and duplicating selects only the copies', async () => {
  const f = fixture('manager');
  const source = { id: 'source', job: 'QA-1', title: 'Source project', status: 'Scripting', statusId: 'status', g: 'prod', iso: {}, cf: {} };
  f.D.rows = [source];
  f.set = patch => Object.assign(f.s, typeof patch === 'function' ? patch(f.s) : patch);
  f.A = { ...f.A, duplicateProjects: async rows => {
    assert.deepEqual(rows.map(row => row.id), ['source']);
    return ['copy'];
  } };
  const selector = () => compute(f).groups.flatMap(group => group.rows)[0].cells.find(cell => cell.isTitle).pick;
  selector().toggle();
  const manager = compute(f).bulk;
  assert.equal(manager.countText, '1 selected');
  assert.equal(manager.archive, null);
  assert.equal(manager.askDelete, null);
  assert.equal(manager.del, null);
  await manager.duplicate();
  assert.deepEqual(f.s.picked, { copy: true });

  const pending = manager.duplicate();
  selector().toggle();
  await pending;
  assert.deepEqual(f.s.picked, { source: true });

  f.s.bulkConfirm = true;
  assert.equal(compute(f).bulk.confirm, false);
  f.me.perms.delete('projects:create');
  assert.equal(compute(f).bulk.canDuplicate, false);
  f.me.perms.delete('projects:edit');
  assert.equal(selector(), null);
  assert.equal(compute(f).bulk, null);
  f.me.dbRole = 'super_admin';
  f.s.role = 'admin';
  const admin = compute(f).bulk;
  assert.equal(admin.confirm, true);
  assert.equal(typeof admin.archive, 'function');
  assert.equal(typeof admin.del, 'function');
});

test('lost project and brand replies reuse their request IDs after a tab reload', async () => {
  const storage = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  } });
  try {
    for (const operation of ['duplicate', 'brand']) {
      const received = [];
      let calls = 0;
      const sb = { rpc: async (name, args) => {
        calls++;
        assert.equal(name, operation === 'duplicate' ? 'duplicate_board_projects' : 'create_board_brand');
        received.push(args.p_request);
        if (calls === 1) return { error: { message: 'Connection lost after commit' } };
        return { data: operation === 'duplicate' ? ['copy'] : 'kit' };
      } };
      const loadActions = () => loader()('lib/studio/actions.js').makeActions({
        sb, getD: () => ({ ws: { id: 'ws' } }), getMe: () => ({ id: 'actor' }),
        toast() {}, reload: async () => {},
      });
      const send = actions => operation === 'duplicate' ? actions.duplicateProjects([{ id: 'source' }])
        : actions.createBrand({ name: 'Channel', kind: 'channel', account: 'new' });
      if (operation === 'duplicate') assert.deepEqual(await send(loadActions()), []);
      else await assert.rejects(send(loadActions()), e => e.message.includes('Connection lost'));
      const afterRefresh = loadActions();
      await Promise.all([send(afterRefresh), send(afterRefresh)]);
      assert.equal(calls, 2);
      assert.equal(received[0], received[1]);
      await send(afterRefresh);
      assert.notEqual(received[1], received[2]);
      assert.equal(storage.size, 0);
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else delete globalThis.sessionStorage;
  }
});

function reporting() {
  const f = fixture('manager');
  f.D.reportingConnections = [{ provider: 'buffer', status: 'connected', last_synced_at: f.now.toISOString() }];
  f.D.buffer.posts = [
    { text: 'Views only', views: 30 }, { text: 'Impressions only', impressions: 50 },
    { text: 'All metrics', views: 10, impressions: 20, reach: 7 }, { text: 'Zero views', views: 0 }, { text: 'Missing' },
  ].map((p, i) => ({ ...p, sent_at: f.now.toISOString(), service: 'instagram', channel_id: 'ch', post_id: String(i) }));
  return f;
}

test('Content cards and Social totals preserve reported units, zero and unavailable values', () => {
  const f = reporting();
  f.s.nav = 'content';
  const view = compute(f);
  const card = title => view.lib.items.find(i => i.title === title);
  assert.deepEqual(card('Views only').metrics[0], { label: 'Views', value: '30' });
  assert.deepEqual(card('Impressions only').metrics[0], { label: 'Impressions', value: '50' });
  assert.deepEqual(card('All metrics').metrics.slice(0,3).map(m => m.label), ['Views','Impressions','Reach']);
  assert.equal(card('Zero views').metrics[0].value, '0');
  assert.equal(card('Missing').hasMetrics, false);
  assert.equal(view.pg.stats.find(k => k.label === 'Views, all time').value, '40');
  f.s.cView = 'social';
  const social = compute(f);
  assert.match(social.pg.note, /Buffer synced/);
  assert.equal(social.pg.hasGhost, false);
  assert.deepEqual(social.pg.stats.slice(0,3).map(k => k.value), ['40','70','7']);
});

test('Manager Performance sources show metrics with read-only connection state and honest CSV columns', () => {
  const f = reporting();
  f.s.nav = 'perf';
  let exported;
  f.A = { ...f.A, exportCsv: rows => { exported = rows; } };
  const perf = compute(f).perf, source = perf.sources.find(s => s.name === 'Buffer');
  assert.equal(source.status, 'Connected');
  assert.equal(source.stats[1], '40');
  assert.equal(source.action, '');
  assert.equal(perf.openInteg, null);
  assert.equal(perf.syncLabel, '');
  perf.exportCsv();
  assert.deepEqual(exported[0].slice(5,8), ['Views','Impressions','Reach']);
  assert.deepEqual(exported.find(r => r[0]==='Impressions only').slice(5,8), ['',50,'']);
  f.s.pfMetric = 'impressions';
  assert.equal(compute(f).perf.sources.find(s => s.name === 'Buffer').stats[1], '70');
  f.D.reportingConnections[0].status = 'disconnected';
  const historical = compute(f).perf.sources.find(s => s.name === 'Buffer');
  assert.equal(historical.status,'Not connected');
  assert.equal(historical.stats[1],'70');
});

test('weekly plan honors the workspace calendar year across New Year', () => {
  const f = fixture('admin');
  f.now = new Date('2027-01-01T03:00:00Z'); // Dec 31 in the workspace
  f.s.nav = 'daily'; f.s.chatId = 'thread';
  f.D.threads = [{ id:'thread',title:'Week',at:f.now.toISOString(),msgs:[{role:'user',body:'Plan my week'}] }];
  f.D.rows = ['2026-01-02','2027-01-02','2026-12-31'].map((iso,i)=>({
    id:'p'+i,job:'QA-'+i,title:iso,pub:i===2?'Dec 31':'Jan 2',iso:{pub:iso},g:'prod',status:'Scripting',statusId:'status',cf:{},
  }));
  const message = compute(f).chat.msgs.at(-1);
  assert.deepEqual(message.items.map(i=>i.title).sort(), ['2026-12-31','2027-01-02']);
});

test('invoice provider acceptance followed by a failed receipt write is safe to retry',async()=>{
  let previous, attempts=0, receiptWrites=0;
  const invoice = {id:'i',number:'QA-1',contact_email:'billing@example.test',amount_cents:1275,status:'draft'};
  const read = {select(){return this;},eq(){return this;},async maybeSingle(){return {data:invoice};}};
  const member = {ctx:{role:'super_admin',workspace_id:'w',user_id:'u'},supabase:{from:()=>read}};
  const admin = {rpc:async(name,args)=>{
    if(name==='reserve_invoice_delivery') return {data:{id:'stable-intent',message:args.p_message}};
    assert.equal(args.p_receipt,'provider-id');
    return ++receiptWrites===1 ? {error:{message:'simulated failure'}} : {data:null};
  }};
  const {POST}=loader({
    '@/lib/integrations/auth':{getMember:async()=>member,deny:(error,status)=>Response.json({error},{status})},
    '@/lib/supabase/admin':{supabaseAdmin:()=>admin},'next/server':{NextResponse:{json:Response.json}},
    '@/lib/email/message-template':{buildMessageEmail:t=>({subject:t.subject,html:t.lead,text:t.lead})},
    '@/lib/email/send':{sendEmail:async payload=>{
      assert.match(payload.text,/\$12\.75/);
      assert.equal(payload.idempotencyKey,'invoice/stable-intent');
      if(previous) assert.deepEqual(payload,previous); else {previous=payload;attempts++;}
      return {sent:true,id:'provider-id'};
    }},
  })('app/api/finance/invoices/send/route.ts');
  const send=()=>POST(new Request('http://local.test',{method:'POST',body:JSON.stringify({id:'i',previousReceipt:''})}));
  assert.equal((await send()).status,503);
  assert.equal((await (await send()).json()).sent,true);
  assert.equal(attempts,1);
});

test('realtime project updates reuse the board fields and preserve local child data', () => {
  const { updatedProjectRow } = loader()('lib/studio/load.js');
  const { D } = fixture('admin');
  const row = { id:'p', title:'Earlier', archived:false, frameProjectId:null, iso:{editDue:'2026-11-28'}, editorId:'person' };
  const fresh = { id:'p', workspace_id:'ws', title:'Concurrent title', status_id:'status', film_date:'2027-01-03',
    publish_date:null, idea_package:null, archived_at:null, frame_project_id:null };
  const next = updatedProjectRow(D,row,fresh);
  assert.equal(next.title,'Concurrent title');
  assert.equal(next.iso.film,'2027-01-03');
  assert.equal(next.iso.editDue,'2026-11-28');
  assert.equal(next.editorId,'person');
  assert.equal(updatedProjectRow(D,row,{...fresh,archived_at:'2026-11-28'}),null);
});

test('assignment picker sends the selected ID when two editors have the same first name', () => {
  const f = fixture('admin');
  f.D.directory = ['Lane','Lopez'].map((family,i)=>({name:'Sam',full_name:'Sam '+family,id:'sam'+i,role:'editor',status:'active'}));
  f.D.people = Object.fromEntries(f.D.directory.map(p=>[p.id,p]));
  f.D.rows = [{id:'p',job:'QA-1',title:'Board fixture',g:'prod',status:'Scripting',cf:{},editor:'Sam',editorId:'sam0'}];
  f.s.cellEdit = {job:'QA-1',key:'editor',src:'dr'};
  f.s.openJob = 'QA-1';
  const calls = [];
  // The shared planning fixture defaults missing actions to no-ops.
  f.A = {...f.A,setField:(r,k,v,extra)=>calls.push([r.id,k,v,extra.memberId])};
  const picker = compute(f).ce;
  const people = picker.editor;
  assert.ok(people.people.some(p=>p.id==='sam1' && p.name==='Sam Lopez'));
  people.pick('sam1');
  assert.deepEqual(calls,[['p','editor','Sam','sam1']]);
});
