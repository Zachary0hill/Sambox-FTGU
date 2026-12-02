/* eslint-disable @typescript-eslint/no-require-imports -- Standalone regression harness. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loader} = require('./planning-workflow.test.cjs');
const load = loader();
const {planSchema,buildGraph} = load('lib/automations/builder-plan.ts');
const {compile,issuesOf,graphOf} = load('lib/automations/graph.ts');
const choices = {status:[['Filming','Filming']],person:[['member-a','Editor A']]};
function plan(trigger, steps) {
  const validated = planSchema.parse({name:'Handoff',trigger:{request:'When filming',...trigger},steps,enabled:true,lastTest:{ok:true}});
  return buildGraph(validated,'User instructions',choices,'America/Chicago');
}
test('agent branches, approval and assigned tasks compile to the runner graph and survive reopening',()=>{
  const graph = plan({key:'status',value:'Filming'},[
    {type:'split',name:'Editor assigned?',when:[{field:'editor',op:'set'}],yes:[
      {type:'approval', title:'Review'},
      {type:'action',key:'email_editor',message:'Review {{project.title}}'},
    ],no:[{type:'task',title:'Assign an editor',owner:'member-a'}]},
  ]);
  assert.deepEqual(issuesOf(graph,{}),[]);
  assert.equal(graph.lastTest,undefined);
  assert.equal(graph.steps[0].paths[1].steps[0].owner,'member-a');
  assert.deepEqual(compile(graphOf({flow:graph})).actions.map(a=>a.key),['email_editor']);
});
test('unsupported operations, unknown owners and invented workspace values keep the actual node blocked',()=>{
  const graph = plan({key:'status',value:'Imaginary'},[
    {type:'setup',requirement:'Send an SMS to the client'},
    {type:'task',title:'Prepare shoot',owner:'unresolved name'},
  ]);
  assert.deepEqual(issuesOf(graph,{}).map(x=>x.id),['trigger',...graph.steps.map(n=>n.id)]);
  assert.equal(graph.steps[1].owner,'');
  assert.equal(graph.steps[1].ownerRequest,'unresolved name');
});
test('digest setup, projectless scopes and webhook secrets come from the application',()=>{
  const graph = plan({key:'schedule',value:'weekdays@09:00'},[
    {type:'action',key:'slack_production_digest',message:''},{type:'action',key:'email_editor'},
  ]);
  assert.equal(graph.trigger.tz,'America/Chicago');
  assert.deepEqual(issuesOf(graph,{}).map(x=>x.title),['Choose a Slack channel','Connect Slack','Manual setup required']);
  const hook=plan({key:'webhook',value:'chosen-by-model',secret:'chosen'},[]);
  assert.match(hook.trigger.value,/^[a-f0-9]{32}$/);
  assert.equal(hook.trigger.secret,undefined);
});
test('only Super Admin chat registers the agent and repeated calls share one inactive draft',async()=>{
  let count=0;
  const {assistantTools}=loader({
    ai:{tool:o=>o},
    './workflow-builder':{workflowBrief:require('zod').z.string(), saveAssistantWorkflow:async()=>{count++;return {proposal:{kind:'workflow',workflowId:'draft'}};}},
  })('lib/ai/tools.ts');
  const env={member:{supabase:{},ctx:{role:'manager',workspace_id:'ws'}},workflowTurn:{id:'turn',text:'Build a workflow'}};
  assert.equal(assistantTools(env).build_workflow,undefined);
  env.member.ctx.role='super_admin';
  const tool=assistantTools(env).build_workflow;
  const results=await Promise.all([1,2].map(()=>tool.execute({brief:'Build a workflow'},{})));
  assert.equal(count,1);assert.deepEqual(results[0],results[1]);
});
