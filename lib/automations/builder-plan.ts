import { z } from 'zod';
import { actionById, actionsFor, triggerById, triggerFitsRequest, triggerFromRequest } from './catalog';
import { emptyGraph, FIELDS, newId, webhookToken, type Crit, type Node } from './graph';
import { parseRule } from './schedule';

export type Choices = Record<string, [string, string][]>;
const short = z.string().trim().max(240);
const rule = z.object({ field: short, op: z.enum(['is','is_not','set','empty']), value: short.default('') });
const message = z.string().trim().max(2000);
const action = z.object({ type: z.literal('action'), key: short, message: message.default('') });
const task = z.object({ type: z.literal('task'), title: short.min(1), owner: short, note: message.default('') });
const setup = z.object({ type: z.literal('setup'), requirement: message.min(1) });
const delay = z.object({ type: z.literal('delay'), amount: z.number().int().positive().max(525600), unit: z.enum(['minutes','hours','days']) });
const approval = z.object({ type: z.literal('approval'), title: short, note: message.default(''), timeoutHours: z.number().int().min(0).max(8760).default(0) });
const leaf = z.discriminatedUnion('type', [action, task, setup, delay, approval]);
type PlanStep = z.infer<typeof leaf> | {type:'split'; name:string; when:Crit[]; yes:PlanStep[]; no:PlanStep[]};
const step: z.ZodType<PlanStep> = z.lazy(() => z.union([leaf, z.object({
  type: z.literal('split'), name: short, when: z.array(rule).min(1).max(10),
  yes: z.array(step).max(40), no: z.array(step).max(40),
})]));
export const planSchema = z.object({
  name: short.min(1),
  trigger: z.object({key: short, value: short.default(''), timezone: short.default(''), request: short, filters: z.array(rule).max(10).default([])}),
  steps: z.array(step).max(40),
});

// Models split one action into a step per clause ("send it to Buffer", "save it as a draft"). Back-to-back copies of
// an action that takes no message do the same thing twice, so one is kept. Move Status to the next step is left alone:
// two in a row move two stages.
export function once(steps: Node[]) {
  return steps.filter((n, i) => {
    const prev = steps[i - 1];
    return !(prev && n.type === 'action' && prev.type === 'action' && n.key && n.key === prev.key
      && n.key !== 'status_next' && !actionById(n.key)?.message);
  });
}

const uses = (steps: PlanStep[], key: string): boolean =>
  steps.some(s => (s.type === 'action' && s.key === key) || (s.type === 'split' && (uses(s.yes, key) || uses(s.no, key))));

export function buildGraph(plan: z.infer<typeof planSchema>, request: string, choices: Choices, workspaceTz: string) {
  const graph = emptyGraph();
  graph.byAgent = true;
  graph.description = request;
  const t = plan.trigger;
  const def = triggerById(t.key);
  const values = def?.values === 'statuses' ? choices.status : def?.values;
  graph.trigger.key = def?.key || '';
  graph.trigger.text = t.request;
  graph.trigger.value = values ? values.find(([id]) => id === t.value)?.[0] || '' : '';
  // Small models pick a trigger that contradicts their own restatement of it (Editor Status → Approved for "Status
  // changes to Scheduled"). When the sentence names exactly one stage, it wins over the picked key and value. A blank or
  // invented value stays blank, so the canvas asks for it.
  if (t.request && graph.trigger.value && !triggerFitsRequest(graph.trigger.key, graph.trigger.value, t.request)) {
    const named = triggerFromRequest(t.request, (choices.status || []).map(([id]) => id));
    if (named) Object.assign(graph.trigger, named);
  }
  // A Scheduled handoff to Buffer drafts uses Project enters Scheduled in Publishing: it fires on the same move, and the
  // Buffer drafts queue only counts a live workflow on that trigger (buffer_draft_readiness).
  if (graph.trigger.key === 'status' && graph.trigger.value.toLowerCase() === 'scheduled' && uses(plan.steps, 'buffer_draft')) {
    graph.trigger.key = 'publishing_scheduled';
    graph.trigger.value = '';
  }
  if (def?.key === 'webhook') graph.trigger.value = webhookToken();
  if (def?.key === 'schedule') {
    const tz = t.timezone || workspaceTz;
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      graph.trigger.tz = tz;
      graph.trigger.value = parseRule(t.value) ? t.value : '';
    } catch { graph.trigger.value = ''; }
  }

  function resolve(value: string, options: [string,string][]) {
    if (options.some(([id]) => id === value)) return value;
    const matches = options.filter(([,label]) => label.trim().toLowerCase() === value.trim().toLowerCase());
    return matches.length === 1 ? matches[0][0] : '';
  }
  function checkedRule(r: Crit): Crit {
    const f = FIELDS.find(x => x.key === r.field && x.ops.includes(r.op));
    if (!f) return {field:'', op:'is', value:''};
    if (r.op === 'set' || r.op === 'empty') return {...r, value:''};
    return {...r, value:resolve(r.value,choices[f.source || ''] || [])};
  }
  graph.trigger.filters = t.filters.map(checkedRule);
  let count = 0;
  function node(s: PlanStep, depth: number): Node {
    if (++count > 80 || depth > 5) throw new Error('The plan exceeds the canvas step limit.');
    const base = {id:newId(), tags:[]};
    const missing = (note: string): Node => ({...base, type:'action', key:'', title:'Manual setup', note});
    switch (s.type) {
      case 'setup': return missing(s.requirement);
      case 'action':
        if (!actionsFor(graph.trigger.key).some(a => a.key === s.key)) return missing('Choose an action for ' + s.key);
        return {...base, ...s, message: actionById(s.key)?.message ? s.message : ''};
      case 'task': {
        const owner = s.owner && resolve(s.owner,choices.person);
        return {...base,...s,owner,...(s.owner && !owner ? {ownerRequest:s.owner} : {})};
      }
      case 'delay':
      case 'approval': return {...base, ...s};
      case 'split': return {...base, type:'split', name:s.name, paths:[
        {id:newId('p'), name:'Yes', when:s.when.map(checkedRule), steps:once(s.yes.map(n => node(n,depth+1)))},
        {id:newId('p'), name:'No', when:[], steps:once(s.no.map(n => node(n,depth+1)))},
      ]};
    }
  }
  graph.steps = once(plan.steps.map(n => node(n,0)));
  return graph;
}
