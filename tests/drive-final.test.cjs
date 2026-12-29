/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loader} = require('./planning-workflow.test.cjs');
const load = loader();
const {driveRef,driveRefFromFields,driveRefsFromFields,pickDriveFinal,isFinalFolder,driveFinalPath,isDriveImport} = load('lib/integrations/drive-link.ts');

test('Drive links name a folder or a file, and nothing else counts',()=>{
  assert.deepEqual(driveRef('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=drive_link'),{kind:'folder',id:'1AbCdEfGhIjKlMnOp'});
  assert.deepEqual(driveRef('https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMnOp'),{kind:'folder',id:'1AbCdEfGhIjKlMnOp'});
  assert.deepEqual(driveRef('https://drive.google.com/file/d/1ZyXwVuTsRqPoNm/view?usp=sharing'),{kind:'file',id:'1ZyXwVuTsRqPoNm'});
  assert.deepEqual(driveRef('https://drive.google.com/open?id=1ZyXwVuTsRqPoNm'),{kind:'file',id:'1ZyXwVuTsRqPoNm'});
  assert.equal(driveRef('https://next.frame.io/share/abc/view/def'),null);
  assert.equal(driveRef('http://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'),null);
  assert.equal(driveRef('https://drive.google.com.evil.test/drive/folders/1AbCdEfGhIjKlMnOp'),null);
  assert.equal(driveRef('not a link'),null);
});

test('Files & media values give the first Drive link, skipping uploads',()=>{
  const values = [[{asset_id:'a',name:'cut.mov',path:'x'}],[{url:'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=drive_link',name:'drive.google.com'}]];
  assert.deepEqual(driveRefFromFields(values),{kind:'folder',id:'1AbCdEfGhIjKlMnOp'});
  assert.equal(driveRefFromFields([null,[],[{url:'https://example.com'}]]),null);
  const two = [[{url:'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'},{url:'https://drive.google.com/drive/folders/1QrStUvWxYz01234'}],[{url:'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'}]];
  assert.deepEqual(driveRefsFromFields(two).map(r=>r.id),['1AbCdEfGhIjKlMnOp','1QrStUvWxYz01234']);
});

test('the Final is the newest video named final, else the newest one not marked raw or draft',()=>{
  const v = (name,modifiedTime,mimeType='video/mp4') => ({id:name,name,mimeType,modifiedTime});
  assert.equal(pickDriveFinal([v('Cut FINAL.mp4','2026-12-01'),v('Cut v3.mp4','2026-12-10'),v('notes.txt','2026-12-11','text/plain')]).name,'Cut FINAL.mp4');
  assert.equal(pickDriveFinal([v('raw A001.mov','2026-12-12','video/quicktime'),v('Cut v3.mp4','2026-12-10'),v('Cut v2.mp4','2026-12-01')]).name,'Cut v3.mp4');
  assert.equal(pickDriveFinal([v('export.mov','2026-12-10','application/octet-stream')]).name,'export.mov');
  assert.equal(pickDriveFinal([v('raw.mov','2026-12-10'),v('thumb.png','2026-12-10','image/png')]),null);
  assert.equal(isFinalFolder({id:'f',name:'Finals',mimeType:'application/vnd.google-apps.folder'}),true);
  assert.equal(isFinalFolder({id:'f',name:'Raw',mimeType:'application/vnd.google-apps.folder'}),false);
});

test('each Drive revision gets one storage path under the project, ending in a video extension',()=>{
  const path = driveFinalPath('ws','proj',{id:'1ZyX',name:'My Cut (final)!.mov',mimeType:'video/quicktime',md5Checksum:'abcdef0123456789ffff'});
  assert.equal(path,'ws/proj/final/drive-1ZyX-abcdef0123456789-My-Cut-final-.mov');
  assert.match(driveFinalPath('ws','proj',{id:'1ZyX',name:'Final',mimeType:'video/mp4',modifiedTime:'2026-12-01T00:00:00Z'}),/^ws\/proj\/final\/drive-1ZyX-\d+-Final\.mp4$/);
  assert.equal(isDriveImport(path),true);
  assert.equal(isDriveImport('ws/proj/final/abc-cut.mp4'),false);
});

test('a project with only a Frame.io link is told why Buffer cannot use it, and a Drive link still wins',async()=>{
  const {hasFrameLink} = load('lib/integrations/drive-link.ts');
  assert.equal(hasFrameLink([[{asset_id:'a',path:'x'}],[{url:'https://next.frame.io/project/abc'}]]),true);
  assert.equal(hasFrameLink([[{url:'https://f.io/AbC123'}]]),true);
  assert.equal(hasFrameLink([[{url:'https://frame.io.evil.test/x'}],[{url:'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'}],null]),false);

  const run = async (project,links) => {
    const rows = {projects:project,custom_fields:[{id:'f1',sort:1}],project_field_values:[{field_id:'f1',value:links.map(url=>({url}))}]};
    const from = (table) => { const q = {select:()=>q,eq:()=>q,in:()=>q,order:()=>q,single:async()=>({data:rows[table]}),then:(ok)=>ok({data:[].concat(rows[table])})}; return q; };
    const {projectDriveRefs,findDriveFinal} = loader({'@/lib/supabase/admin':{supabaseAdmin:()=>({from})},'./secrets':{getIntegration:async()=>({secret:{},config:{}})},'./providers/google-oauth':{googleAccessToken:async()=>({token:'t',scopes:[]}),googleApiError:()=>'error'}})('lib/integrations/drive-final.ts');
    return {info:await projectDriveRefs('p','ws'),find:()=>findDriveFinal('p','ws')};
  };
  const none = {frame_project_id:null,frame_asset_id:null};
  const frame = await run(none,['https://next.frame.io/project/abc']);
  assert.deepEqual(frame.info,{refs:[],frame:true,ours:null});
  await assert.rejects(frame.find(),/Frame[.]io link but no Google Drive folder/);
  await assert.rejects((await run({...none,frame_project_id:'linked'},[])).find(),/Frame[.]io/);
  await assert.rejects((await run(none,[])).find(),e=>!/Frame/.test(e.message)&&/Drive/.test(e.message));
  assert.equal((await run(none,['https://next.frame.io/project/abc','https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'])).info.refs.length,1);
});
