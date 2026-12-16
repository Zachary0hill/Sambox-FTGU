// Workspace pages: Daily, Inbox, Content, Brand, Settings. Ported from the design's pagesVals().
import { relTime, dayGroup, fmtCount, MONTHS, startOfDay, first } from './model';
import { requestsWorkflow } from '../workflow/intent';
import { forgetAssistantInfo } from './load';
import { perfVals } from './vals-perf';
import { SOCIALS, SOCIAL_HOSTS as socialHosts, socialOf } from './socials';

// The browser's speech recognizer while the assistant is dictating; one at a time across both composers.
let dictation = null;
// Aborts the answer being generated (the Stop button). One answer at a time.
let stopper = null;
// The member's model and Fast / Think choice, kept on this device.
const lsGet = (k) => { try { return window.localStorage.getItem(k) || ''; } catch { return ''; } };
const lsSet = (k, v) => { try { if (v) window.localStorage.setItem(k, v); else window.localStorage.removeItem(k); } catch { /* private mode */ } };

export function pagesVals(c) {
  const s = c.s, set = c.set, dark = c.dark, TONE = c.TONE, DARKFILL = c.DARKFILL, toolStyle = c.toolStyle, actColor = c.actColor;
  const TYPEFILL = c.TYPEFILL, fillFor = c.fillFor, dueState = c.dueState, di = c.di, TODAY = c.TODAY, scoped = c.scoped, allRows = c.allRows;
  const ROLES = c.ROLES, page = c.page, role = s.role, isSponsor = role === 'sponsor';
  const D = c.D, A = c.A, me = c.me, now = c.now, acctName = c.acctName;
  const solid = (tn) => dark ? DARKFILL[tn] : [TONE[tn][3], '#FFFFFF'];
  const hardBlock = (f, h) => 'display: inline-flex; align-items: center; height: ' + (h || 26) + 'px; padding: 0 10px; border-radius: 0; font-size: 12px; font-weight: 600; white-space: nowrap; background: ' + (f ? f[0] : 'var(--chip)') + '; color: ' + (f ? f[1] : 'var(--ink-3)') + ';';
  const sw = (on) => ({
    on: on ? 'true' : 'false',
    track: 'position: relative; display: block; width: 40px; height: 24px; border-radius: 999px; background: ' + (on ? 'var(--inv)' : 'var(--border-strong)') + '; transition: background .15s ease;',
    knob: 'position: absolute; top: 3px; left: ' + (on ? '19px' : '3px') + '; width: 18px; height: 18px; border-radius: 999px; background: ' + (on ? 'var(--inv-ink)' : 'var(--surface)') + '; transition: left .15s ease;'
  });
  const GRAYP = 'display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 7px; box-sizing: border-box; border-radius: 999px; background: var(--chip-2); color: var(--ink-2); font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums;';
  const tab = (label, count, on, pick) => ({ label: label, count: String(count), badge: GRAYP, pressed: on ? 'true' : 'false', pick: pick, style: toolStyle(on), swatch: 'display: none;' });
  const rowById = {};
  allRows.forEach((r) => { rowById[r.id] = r; });
  const openProj = (job, dTab) => () => set({ nav: 'projects', openJob: job, dTab: dTab || 'overview', draft: '', menu: '' });
  const scopedId = {};
  scoped.forEach((r) => { scopedId[r.id] = true; });
  const seg2 = (on) => 'min-height: 36px; padding: 0 14px; border: 0; border-radius: 10px; cursor: pointer; font-size: 13px; ' + (on ? 'background: var(--surface); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,0.06), 0 4px 12px rgba(0,0,0,0.06);' : 'background: transparent; color: var(--muted);');
  const whoOf = (id, label) => (id && id === me.id ? 'You' : (label || 'Team'));

  // ---------- Daily assistant ----------
  const firstName = isSponsor ? acctName : me.name;
  const lateRows = scoped.filter((r) => dueState('editDue', r) === 'late' || dueState('thumbDue', r) === 'late');
  const pend = scoped.filter((r) => r.approval === 'Pending' && (!isSponsor || r.sponsor === acctName));
  const stageN = (id) => scoped.filter((r) => r.g === id).length;
  const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: D.settings?.timezone || 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const dayNumber = d => d ? Date.parse(d + 'T00:00:00Z') / 86400000 : NaN;
  const dayZero = dayNumber(localDay);
  const within = iso => { const n = dayNumber(iso); return n >= dayZero && n <= dayZero + 7; };
  const rowBtn = 'display: flex; align-items: center; gap: 12px; width: 100%; min-height: 60px; padding: 8px 14px 8px 16px; box-sizing: border-box; border: 0; border-bottom: 1px solid var(--line); background: transparent; text-align: left; cursor: pointer; letter-spacing: normal; line-height: 1.3;';
  const item = (r, meta, tag, f) => ({ title: r.title, meta: meta, tag: tag, tagStyle: hardBlock(f, 24) + ' flex: none;', open: openProj(r.job), aria: 'Open ' + r.title, rowStyle: rowBtn });
  const statusItem = (r, meta) => item(r, meta, r.status, fillFor('status', r.status));
  const upcoming = [];
  scoped.forEach((r) => [['editDue', 'Edit due'], ['thumbDue', 'Thumbnail due'], ['pub', 'Publishes']].forEach((p) => { const n = dayNumber(r.iso?.[p[0]]); if (n >= dayZero && !(p[0] === 'editDue' && r.editStatus === 'Approved') && !(p[0] === 'thumbDue' && r.thumb === 'Done')) upcoming.push({ n: n, text: p[1] + ' ' + r[p[0]] + ' on ' + r.title }); }));
  upcoming.sort((a, b) => a.n - b.n);
  const nextDue = upcoming.length ? 'Next up: ' + upcoming[0].text + '.' : 'Nothing is scheduled ahead.';
  const summary = scoped.length + ' projects in your view: ' + stageN('prod') + ' in production, ' + stageN('post') + ' in post production and ' + stageN('pub') + ' publishing.';
  const dayLabel = n => { const d = new Date(n * 86400000); return MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate(); };
  const weekText = dayLabel(dayZero) + ' and ' + dayLabel(dayZero + 7);
  const replyFor = (q) => {
    const t = String(q).toLowerCase();
    if (/late|overdue|behind|past due/.test(t)) {
      if (!lateRows.length) return { text: 'Nothing is past due in your view. ' + nextDue, items: [] };
      return {
        text: lateRows.length + (lateRows.length === 1 ? ' deadline is' : ' deadlines are') + ' past due. Start with these:',
        items: lateRows.map((r) => { const k = dueState('editDue', r) === 'late' ? 'editDue' : 'thumbDue'; return item(r, (k === 'editDue' ? 'Edit due ' : 'Thumbnail due ') + r[k] + '  ·  ' + (k === 'editDue' ? r.editor : r.designer), 'Late', solid('red')); }),
        foot: 'Open one to reassign it or move the deadline.'
      };
    }
    if (/sponsor|approv/.test(t)) {
      return {
        text: pend.length ? pend.length + (pend.length === 1 ? ' sponsor approval is' : ' sponsor approvals are') + ' open.' : 'No sponsor approvals are open in your view.',
        items: pend.map((r) => item(r, 'Sponsor ' + r.sponsor + '  ·  Pub ' + r.pub, r.status, fillFor('status', r.status))),
        foot: isSponsor ? 'Open a project to approve it or request changes.' : 'A project can move to Scheduled once its sponsor approves.'
      };
    }
    if (/week|plan|today|due|schedule|calendar/.test(t)) {
      const rs = scoped.filter((r) => ['film', 'editDue', 'thumbDue', 'pub'].some(k => within(r.iso?.[k])));
      return {
        text: rs.length ? 'Here is what lands between ' + weekText + '.' : 'Nothing lands in the next 7 days. ' + nextDue,
        items: rs.map((r) => statusItem(r, [['film', 'Film'], ['editDue', 'Edit'], ['thumbDue', 'Thumb'], ['pub', 'Pub']].filter((p) => within(r.iso?.[p[0]])).map((p) => p[1] + ' ' + r[p[0]]).join('  ·  '))),
        bullets: lateRows.length ? ['Clear the ' + lateRows.length + ' late deadline' + (lateRows.length === 1 ? '' : 's') + ' first so this week stays on track.'] : [],
        foot: 'Ask for a day by day plan to break this down further.'
      };
    }
    if (/script|caption|hook|outline/.test(t)) {
      const nx = scoped.find((r) => r.status === 'Scripting') || scoped.find((r) => r.status === 'Filming');
      if (!nx) return { text: 'No project is in Scripting or Filming in your view.', items: [] };
      return {
        text: 'Next up to script: ' + nx.title + '.',
        items: [statusItem(nx, [['Film', nx.film], ['Pub', nx.pub], ['Sponsor', nx.sponsor]].filter((p) => p[1]).map((p) => p[0] + ' ' + p[1]).join('  ·  '))],
        foot: 'Open the project to write the script and caption.'
      };
    }
    if (/strateg|idea|content|mix/.test(t)) {
      const ty = {};
      scoped.forEach((r) => { ty[r.type] = (ty[r.type] || 0) + 1; });
      const needClips = allRows.filter((r) => r.status === 'Live' && r.clipping && r.clipping !== 'Done').length;
      return {
        text: scoped.length ? 'Here is the content mix on the board.' : 'There are no projects on the board yet.',
        items: [],
        bullets: scoped.length ? D.types.map((x) => x.label + ': ' + (ty[x.label] || 0) + ' in the pipeline.').concat([
          'Distribution: ' + needClips + ' live video' + (needClips === 1 ? '' : 's') + ' still need clipping.',
          'Sponsors: ' + pend.length + ' approval' + (pend.length === 1 ? '' : 's') + ' open.'
        ]) : []
      };
    }
    const post = scoped.filter((r) => r.g === 'post');
    return {
      text: (/update|status|summary|project/.test(t) ? '' : 'Here is a quick read on the board. ') + summary,
      items: post.map((r) => statusItem(r, [r.editor ? 'Editor ' + r.editor : '', r.editStatus].filter(Boolean).join('  ·  ') || 'Pub ' + r.pub)),
      bullets: [lateRows.length + ' past due deadline' + (lateRows.length === 1 ? '' : 's') + '.', pend.length + ' sponsor approval' + (pend.length === 1 ? '' : 's') + ' open.', nextDue],
      foot: post.length ? 'Those are the projects in post production right now.' : ''
    };
  };

  // app: with an AI model connected, replies come from /api/assistant (stored in ai_messages and streamed while
  // they generate). replyFor() answers when no model is connected, and for older chats saved before AI replies.
  const AI = D.assistant && D.assistant.enabled && !s.aiOff ? D.assistant : null;
  // app: model picker and Fast / Think. A saved pick whose provider is no longer connected falls back to the default.
  const aiProviders = (AI && AI.providers) || [];
  const savedPick = s.aiPick !== undefined ? s.aiPick : (() => { try { return JSON.parse(lsGet('fb.ai.pick') || 'null'); } catch { return null; } })();
  const pickPr = savedPick && aiProviders.find((x) => x.id === savedPick.provider) ? savedPick : null;
  const aiProvider = pickPr ? pickPr.provider : AI ? AI.provider : '';
  const aiModel = pickPr ? pickPr.model : AI ? AI.model : '';
  const aiMode = s.aiMode || lsGet('fb.ai.mode') || (D.assistant && D.assistant.mode) || 'fast';
  const setMode = (v) => { lsSet('fb.ai.mode', v); set({ aiMode: v }); };
  const prName = (id) => (aiProviders.find((x) => x.id === id) || { name: id }).name;
  const TOOL_LABEL = { build_workflow: 'Automations Agent is building your workflow', search_projects: 'Searching projects', run_research: 'Finding the idea', get_project: 'Reading the project', list_ideas: 'Reading ideas', plan_week: 'Checking the week ahead', create_project: 'Creating the project', add_idea: 'Saving the idea', web_search: 'Searching the web', scrape_url: 'Reading the page' };
  const chats = {};
  const pendingChats = s.chatsLocal || {};
  D.threads.forEach((t) => { chats[t.id] = { id: t.id, title: t.title, group: { today: 'Today', yesterday: 'Yesterday', earlier: 'Older' }[dayGroup(t.at, now)], msgs: (t.msgs || t.q.map((q) => ({ role: 'user', body: q }))).slice() }; });
  // A local entry wins while it is generating, holds an error, or is ahead of what the last load returned.
  Object.keys(pendingChats).forEach((id) => {
    const loc = pendingChats[id], cur = chats[id];
    if (!cur || loc.pending || loc.msgs.length > cur.msgs.length || (loc.error && loc.msgs.length >= cur.msgs.length)) chats[id] = Object.assign({}, cur || {}, loc);
  });
  const order = Object.keys(pendingChats).filter((id) => !D.threads.some((t) => t.id === id)).concat(D.threads.map((t) => t.id));
  const cq = (s.chatQ || '').trim().toLowerCase();
  const curId = s.chatId && chats[s.chatId] ? s.chatId : '';
  const inline = (t) => String(t).replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/`([^`]+)`/g, '$1')
    .replace(/(^|\s)\*(\S[^*]*?)\*(?=[\s.,;:!?)]|$)/g, '$1$2').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)').trim();
  const plain = (t) => inline(String(t || '').replace(/^\s*(#{1,6}|[-*•]|\d+[.)]|>)\s+/gm, '')).replace(/\s+/g, ' ');
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mentioned = (body) => scoped.filter((r) => r.job && r.job.length >= 3 && new RegExp('(^|[^A-Za-z0-9-])' + esc(r.job) + '(?![A-Za-z0-9])').test(body)).slice(0, 6)
    .map((r) => statusItem(r, [r.pub ? 'Pub ' + r.pub : '', r.editor ? 'Editor ' + r.editor : '', r.sponsor ? 'Sponsor ' + r.sponsor : ''].filter(Boolean).join('  ·  ') || r.channel));
  // app: assistant proposals. The assistant cannot write; each proposal is a card and the member's click runs the
  // normal client action (A.createProject / A.createIdea) on their own session.
  const isoLabel = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '')); return m ? MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]) : String(iso || ''); };
  const propState = s.propState || {};
  const PROP_CARD = 'display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; border: 1px solid var(--line-3); border-radius: 16px; background: var(--surface);';
  const propCard = (p, msgId, idx, waiting) => {
    if (p.kind === 'workflow_setup') {
      return {kindLabel:'Automations Agent',title:p.title,fields:[],lines:[],hasLines:false,
        btnLabel:'Open AI settings',note:'Review model access or update a provider key.',act:()=>set({aiSettings:true}),
        cardStyle:PROP_CARD,btnStyle:'align-self:flex-start; padding:10px 16px; border-radius:12px; cursor:pointer;'};
    }
    if (p.kind === 'workflow') {
      const lines = Array.isArray(p.blockers) ? p.blockers : [];
      return {
        kindLabel:'Automations Agent · Draft', title:p.title,
        fields:[{label:'Trigger',value:p.trigger},{label:'Steps',value:p.steps},{label:'Model',value:p.model}],
        lines, hasLines:!!lines.length, note:lines.length ? 'Finish setup in the canvas.' : 'Ready for a preview run.',
        btnLabel:'Open workflow', disabled:false, cardStyle:PROP_CARD,
        href:'/admin/automations?flow=' + encodeURIComponent(p.workflowId),
        btnStyle:'align-self:flex-start; padding:10px 16px; background:var(--inv); color:var(--inv-ink); border:0; border-radius:12px; cursor:pointer;',
      };
    }
    const isProject = p.kind === 'project';
    const isResearch = p.kind === 'research';
    const k = (p.kind || '') + ':' + (p.title || '') + ':' + (p.job || p.brandId || p.ideaId || '');
    const st = p.done ? 'done' : propState[k] || '';
    const fields = (isProject
      ? [['Job #', p.job], ['Status', p.status], ['Channel', p.channel], ['Type', p.type], ['Film', isoLabel(p.film)], ['Publish', isoLabel(p.pub)], ['Sponsor', p.sponsor], ['Template', p.template]]
      : isResearch ? [] : [['Brand', p.brand], ['Type', p.type || 'Idea']]).filter((f) => f[1]).map((f) => ({ label: f[0], value: String(f[1]) }));
    const lines = isProject ? [] : (Array.isArray(p.body) ? p.body : []).slice(0, 4).map((x) => { const t = String(x); return t.length > 220 ? t.slice(0, 219) + '…' : t; });
    const setSt = (v) => set((cur) => ({ propState: Object.assign({}, cur.propState || {}, { [k]: v }) }));
    const run = () => {
      if (st === 'busy' || waiting) return;
      if (st === 'done') { if (isProject) openProj(p.job)(); else set({ nav: 'ideas' }); return; }
      setSt('busy');
      const tpl = p.template ? D.templates.find((t) => t.name === p.template) || null : null;
      const job = isResearch ? A.runIdeaResearch({ id: p.ideaId }) : isProject
        ? A.createProject({ requestId: 'proposal/' + msgId + '/' + idx, title: p.title, job: p.job, channel: p.channel, type: p.type, status: p.status, film: p.film || null, pub: p.pub || null, sponsor: p.sponsor || '', template: tpl })
        : A.createIdea({ title: p.title, brandId: p.brandId, titleOptions: p.titleOptions || [], thumbnailBrief: p.thumbnailBrief || '', type: p.type || 'Idea', body: Array.isArray(p.body) ? p.body : [], refs: Array.isArray(p.refs) ? p.refs : [] });
      Promise.resolve(job).then((out) => {
        if (out === false) { setSt(''); return; }
        setSt('done');
        A.markProposalDone(msgId, idx);
        A.toast(isResearch ? 'Research started on ' + p.title + '.' : isProject ? 'Created ' + p.title + '.' : 'Added ' + p.title + ' to Ideas & Research.');
      }).catch((err) => { setSt(''); A.toast((err && err.message) || 'Could not save it.'); });
    };
    const label = isResearch && !waiting && st !== 'done' ? (st === 'busy' ? 'Starting…' : 'Run research') : waiting ? 'Waiting for the answer…' : st === 'busy' ? (isProject ? 'Creating…' : 'Adding…') : st === 'done' ? (isProject ? 'Open project' : 'Open Ideas & Research') : isProject ? 'Create project' : 'Add idea';
    const primary = !waiting && st !== 'done';
    return {
      kindLabel: isResearch ? 'Idea research' : isProject ? 'New project' : 'New ' + String(p.type || 'Idea').toLowerCase(), title: String(p.title || ''),
      fields: fields, lines: lines, hasLines: lines.length > 0,
      note: st === 'done' ? (isResearch ? 'Started.' : isProject ? 'Created.' : 'Added.') : isResearch ? 'Nothing runs until you click. It costs a few cents.' : 'Nothing is saved until you click.',
      btnLabel: label, act: run, disabled: waiting || st === 'busy', cardStyle: PROP_CARD,
      btnStyle: 'align-self: flex-start; min-height: 40px; padding: 0 16px; border: 0; border-radius: 12px; font-size: 14px; font-weight: 600; cursor: ' + (waiting || st === 'busy' ? 'default' : 'pointer') + '; background: ' + (primary ? 'var(--inv)' : 'var(--chip-2)') + '; color: ' + (primary ? 'var(--inv-ink)' : 'var(--ink-2)') + ';' + (waiting || st === 'busy' ? ' opacity: 0.6;' : '')
    };
  };
  const AI_WRAP = 'display: flex; align-items: flex-start; gap: 12px;';
  const aiMsg = (o) => {
    const items = o.items || [];
    return { isUser: false, isAi: true, rich: null, live: false, thinking: null, steps: [], actions: null, waiting: '', isLast: false, text: o.text || '', hasText: !!o.text, blocks: o.blocks || [], hasBlocks: !!(o.blocks && o.blocks.length), cards: o.cards || [], hasCards: !!(o.cards && o.cards.length), items: items, hasItems: items.length > 0, bullets: [], hasBullets: false, foot: o.foot || '', hasFoot: !!o.foot, wrapStyle: AI_WRAP };
  };
  const groups = ['Today', 'Yesterday', 'Older'].map((g) => ({
    title: g,
    items: order.map((id) => chats[id]).filter((ch) => ch && ch.group === g && (!cq || ch.title.toLowerCase().includes(cq))).map((ch) => {
      const on = ch.id === curId;
      const last = ch.msgs[ch.msgs.length - 1];
      return {
        title: ch.title, current: on ? 'page' : 'false',
        preview: ch.pending ? 'Thinking…' : ch.error ? ch.error : !last ? '' : last.role === 'assistant' ? plain(last.body) : replyFor(last.body).text,
        pick: () => set({ chatId: ch.id, chatDraft: '' }),
        style: 'display: flex; align-items: flex-start; gap: 10px; width: 100%; min-height: 56px; padding: 8px 12px; box-sizing: border-box; border: 0; border-radius: 12px; text-align: left; cursor: pointer; letter-spacing: normal; line-height: 1.3; color: var(--ink-4); background: ' + (on ? 'var(--chip-2)' : 'transparent') + ';'
      };
    })
  })).filter((g) => g.items.length > 0);
  // Rule-based path: store the question, answer locally with replyFor().
  const sendRule = (t, title, threadId, localKey) => {
    set((cur) => {
      const l = Object.assign({}, cur.chatsLocal || {});
      const base = chats[localKey] || l[localKey] || { id: localKey, title: title, group: 'Today', msgs: [] };
      const msgs = base.msgs.length && base.msgs[base.msgs.length - 1].role === 'user' && base.msgs[base.msgs.length - 1].body === t ? base.msgs : base.msgs.concat([{ role: 'user', body: t }]);
      l[localKey] = Object.assign({}, base, { msgs: msgs, pending: false, stream: '', tool: '', error: '' });
      return { chatsLocal: l, chatDraft: '' };
    });
    A.sendChat(threadId, threadId ? null : title, t).then((realId) => {
      if (realId && realId !== localKey) set((cur) => { const l = Object.assign({}, cur.chatsLocal || {}); delete l[localKey]; return { chatsLocal: l, chatId: cur.chatId === localKey ? realId : cur.chatId }; });
    });
  };
  const send = (txt) => {
    const t = String(txt == null ? (s.chatDraft || '') : txt).trim();
    if (!t || (curId && chats[curId].pending)) return;
    const title = t.length > 44 ? t.slice(0, 44) + '…' : t;
    const realCur = curId && curId.indexOf('local-') !== 0 ? curId : null;
    let key = curId || 'local-' + Date.now();
    if (!AI && !(role === 'admin' && !realCur && requestsWorkflow(t))) {
      set({ chatId: key });
      sendRule(t, title, realCur, key);
      return;
    }
    const base = curId ? chats[curId] : { id: key, title: title, group: 'Today', msgs: [] };
    const entry = Object.assign({}, base, { msgs: base.msgs.concat([{ role: 'user', body: t }]), pending: true, stream: '', tool: '', error: '', proposals: [], think: '', thinkAt: 0, thinkMs: 0, steps: [], mode: aiMode });
    const patch = (fn) => set((cur) => { const l = Object.assign({}, cur.chatsLocal || {}); if (l[key]) l[key] = Object.assign({}, l[key], fn(l[key])); return { chatsLocal: l }; });
    set((cur) => ({ chatsLocal: Object.assign({}, cur.chatsLocal || {}, { [key]: entry }), chatId: key, chatDraft: '' }));
    if (stopper) stopper.abort();
    const ctl = new AbortController();
    stopper = ctl;
    A.askAssistant(realCur, title, t, (ev) => {
      if (ev.type === 'thread' && ev.id && ev.id !== key) {
        const old = key;
        key = ev.id;
        set((cur) => { const l = Object.assign({}, cur.chatsLocal || {}); l[key] = Object.assign({}, l[old], { id: key }); delete l[old]; return { chatsLocal: l, chatId: cur.chatId === old ? key : cur.chatId }; });
      } else if (ev.type === 'text') patch((e) => ({ stream: ev.text, think: ev.thinking, thinkAt: e.thinkAt || (ev.thinking ? Date.now() : 0) }));
      else if (ev.type === 'thought') patch(() => ({ thinkMs: ev.ms }));
      else if (ev.type === 'tool') patch((e) => ({ tool: ev.name, steps: (e.steps || []).concat([{ name: ev.name, done: false }]) }));
      else if (ev.type === 'tool-done') patch((e) => { const st = (e.steps || []).slice(); const i = st.findIndex((x) => x.name === ev.name && !x.done); if (i >= 0) st[i] = { name: ev.name, done: true }; return { steps: st, tool: '' }; });
      else if (ev.type === 'proposal') patch(() => ({ proposals: ev.proposals }));
      // The server moved to another provider (the first was out of credits or rejected its key). Say so in the steps.
      else if (ev.type === 'model') patch((e) => ({ steps: (e.steps || []).concat([{ name: 'fallback', label: ev.note, done: true }]) }));
    }, { provider: aiProvider, model: aiModel, mode: aiMode, signal: ctl.signal }).then((r) => {
      if (stopper === ctl) stopper = null;
      if (r.noModel) {
        // The model was disconnected since the page loaded: answer from board data instead.
        set({ aiOff: true });
        patch((e) => ({ pending: false, msgs: e.msgs.slice(0, -1) }));
        sendRule(t, title, realCur, key);
        return;
      }
      const props = r.proposals || [];
      const meta = Object.assign({ provider: r.provider || aiProvider, model: r.model || aiModel, mode: aiMode }, props.length ? { proposals: props } : {}, r.thinking.trim() ? { thinking: r.thinking.trim(), thinkMs: r.thinkMs } : {}, r.stopped ? { stopped: true } : {});
      patch((e) => ({ pending: false, stream: '', tool: '', proposals: [], think: '', steps: [], error: r.stopped ? '' : r.error || '', msgs: r.text.trim() || props.length ? e.msgs.concat([{ role: 'assistant', body: r.text.trim(), meta: meta }]) : e.msgs }));
    });
  };
  const msgs = [];
  const MODE_NAME = { fast: 'Fast', think: 'Think' };
  if (curId) {
    const ch = chats[curId], list = ch.msgs || [];
    const lastAi = list.map((m) => m.role).lastIndexOf('assistant');
    list.forEach((m, i) => {
      if (m.role === 'assistant') {
        const meta = m.meta || {};
        const props = Array.isArray(meta.proposals) ? meta.proposals : [];
        // Regenerate asks the question before this reply again, as a new turn.
        const q = list.slice(0, i).reverse().find((x) => x.role === 'user');
        const info = [meta.provider ? prName(meta.provider) : '', meta.model || '', MODE_NAME[meta.mode] || '', meta.stopped || /stopped/.test(meta.error || '') ? 'Stopped' : ''].filter(Boolean).join('  ·  ');
        msgs.push(Object.assign(aiMsg({ items: mentioned(m.body), cards: props.map((p, j) => propCard(p, m.id, j, false)) }), {
          rich: m.body, live: false, isLast: i === lastAi,
          thinking: meta.thinking ? { text: meta.thinking, live: false, ms: meta.thinkMs || 0 } : null,
          actions: m.body ? { text: m.body, info: info, regenerate: AI && q && i === lastAi && !ch.pending ? () => send(q.body) : null } : null
        }));
        return;
      }
      msgs.push({ isUser: true, isAi: false, text: m.body, wrapStyle: 'display: flex; justify-content: flex-end;' });
      const nx = list[i + 1];
      if ((nx && nx.role === 'assistant') || (i === list.length - 1 && (ch.pending || ch.error))) return;
      const rp = replyFor(m.body);
      const items = rp.items || [], bullets = rp.bullets || [];
      msgs.push(Object.assign(aiMsg({ text: rp.text, items: items, foot: rp.foot || '' }), { bullets: bullets, hasBullets: bullets.length > 0 }));
    });
    if (ch.pending) {
      // While generating: Thinking block (live until the answer starts), tool steps, then the reply with a caret.
      const steps = (ch.steps || []).map((x) => ({ label: x.label || (TOOL_LABEL[x.name] || 'Working') + (x.done ? '' : '…'), done: x.done }));
      const answering = !!ch.stream;
      const thinkLive = !answering && !!ch.think;
      msgs.push(Object.assign(aiMsg({ cards: (ch.proposals || []).map((p, j) => propCard(p, null, j, true)) }), {
        rich: ch.stream, live: answering, isLast: true, steps: steps,
        thinking: ch.think ? { text: ch.think, live: thinkLive, ms: ch.thinkMs || (ch.thinkAt ? Date.now() - ch.thinkAt : 0), startedAt: ch.thinkAt } : null,
        // No reasoning text yet and nothing written: the shimmering placeholder.
        waiting: !answering && !ch.think && !steps.some((x) => !x.done) ? (ch.mode === 'think' ? 'Thinking' : 'Working on it') : ''
      }));
    } else if (ch.error) {
      msgs.push(aiMsg({ text: ch.error, foot: 'Send the message again, or start a new chat.' }));
    }
  }

  const edits = scoped.filter((r) => r.editStatus), thumbs = scoped.filter((r) => r.thumb), apps = scoped.filter((r) => r.approval);
  const totalD = edits.length + thumbs.length + apps.length;
  const doneD = edits.filter((r) => r.editStatus === 'Approved').length + thumbs.filter((r) => r.thumb === 'Done').length + apps.filter((r) => r.approval === 'Approved').length;
  const pct = totalD ? Math.round(doneD / totalD * 100) : 0;
  const PRI = { High: 'red', Med: 'blue', Low: 'gray' };
  const pendingTasks = c.tasks.filter((t) => !t.done);
  // Audience reach from content_metrics on the projects in view.
  const metricOf = c.metricOf;
  const reachRows = c.catalogRows.concat(scoped).filter((r) => metricOf[r.id]).sort((a, b) => (di(a.pub) || 0) - (di(b.pub) || 0));
  const reachTotal = reachRows.reduce((a, r) => a + Number(metricOf[r.id].views || 0), 0);
  let accum = 0;
  const rv = reachRows.length > 1 ? reachRows.map((r) => (accum += Number(metricOf[r.id].views || 0))) : [];
  const mn = Math.min.apply(null, rv), mx = Math.max.apply(null, rv);
  const spark = rv.length < 2 ? '' : rv.map((v, i) => (i * 120 / (rv.length - 1)).toFixed(1) + ',' + (22 - (v - mn) / Math.max(1, mx - mn) * 20).toFixed(1)).join(' ');
  const reach = [fmtCount(reachTotal), rv, isSponsor ? 'Views on your projects' : 'Views across ' + reachRows.length + ' published videos'];
  const cardStyle = (i) => 'display: flex; flex-direction: column; gap: 12px; min-width: 0; padding: 16px; box-sizing: border-box; border: 1px solid var(--line-3); border-radius: 18px; background: var(--surface); box-shadow: 0 1px 2px rgba(0,0,0,0.04), 0 12px 32px rgba(0,0,0,0.07); animation-delay: ' + (60 + i * 50) + 'ms;';
  const ico = (tn) => { const f = solid(tn); return 'width: 24px; height: 24px; flex: none; display: inline-flex; align-items: center; justify-content: center; background: ' + f[0] + '; color: ' + f[1] + ';'; };
  const card = (o, i) => Object.assign({ isBar: false, isSeg: false, isChips: false, isSpark: false, segs: [], chips: [], spark: '', sparkColor: '', barStyle: '' }, o, { style: cardStyle(i) });
  const STAGE_C = { prod: '#F08A5D', post: '#E0567F', pub: '#A66BD6' };
  const tasksCard = isSponsor
    ? { label: 'Approvals', value: String(pend.length), sub: pend.length ? 'Next: ' + pend[0].title : 'Nothing waiting on you', chips: pend.map(() => ({ style: 'flex: 1; background: ' + solid('amber')[0] + ';' })) }
    : { label: 'Tasks & reminders', value: String(pendingTasks.length), sub: pendingTasks.length ? 'Next: ' + pendingTasks[0].text : 'All tasks done', chips: pendingTasks.map((t) => ({ style: 'flex: 1; background: ' + (PRI[t.pr] === 'gray' ? 'var(--border-strong)' : solid(PRI[t.pr])[0]) + ';' })) };
  if (!tasksCard.chips.length) tasksCard.chips = [{ style: 'flex: 1; background: var(--chip-2);' }];
  const kcards = [
    card({ label: 'Productivity', value: pct + '%', sub: doneD + ' of ' + totalD + ' deliverables done', icon: 'M22 12h-4l-3 9L9 3l-3 9H2', iconStyle: ico('green'), isBar: true, barStyle: 'display: block; height: 6px; width: ' + pct + '%; background: ' + solid('green')[0] + ';' }, 0),
    card({ label: 'Projects', value: String(scoped.length), sub: stageN('prod') + ' prod  ·  ' + stageN('post') + ' post  ·  ' + stageN('pub') + ' publishing', icon: 'M3 3h18v18H3zM8 7v7M12 7v4M16 7v10', iconStyle: ico('blue'), isSeg: true, segs: ['prod', 'post', 'pub'].map((g) => ({ style: 'flex: ' + (stageN(g) || 0.0001) + ' 1 0; background: ' + STAGE_C[g] + ';' + (stageN(g) ? '' : ' display: none;') })) }, 1),
    card(Object.assign({ icon: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11', iconStyle: ico('amber'), isChips: true }, tasksCard), 2),
    card({ label: 'Project video views', value: reach[0], sub: 'Tracked project videos · ' + reach[2], icon: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', iconStyle: ico('violet'), isSpark: rv.length > 1, spark: spark, sparkColor: solid('violet')[0] }, 3)
  ];
  const Q = isSponsor
    ? [['Project update', 'Give me a project update', 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5', 'green'], ['My approvals', 'Which sponsor approvals are open?', 'M20 6 9 17l-5-5', 'violet'], ['Plan my week', 'Plan my week', 'M3 4h18v18H3zM16 2v4M8 2v4M3 10h18', 'amber'], ['Content mix', 'Give me the content mix', 'M3 3v18h18M7 14l4-4 4 4 5-5', 'blue']]
    : [['Project update', 'Give me a project update', 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5', 'green'], ['What is late?', 'What is late?', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2', 'red'], ['Plan my week', 'Plan my week', 'M3 4h18v18H3zM16 2v4M8 2v4M3 10h18', 'amber'], ['Next to script', 'What is next to script?', 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z', 'violet']];
  const quick = Q.map((q) => { const f = solid(q[3]); return { label: q[0], icon: q[2], pick: () => send(q[1]), tileStyle: 'width: 32px; height: 32px; flex: none; display: inline-flex; align-items: center; justify-content: center; background: ' + f[0] + '; color: ' + f[1] + ';' }; });
  const hour = now.getHours();
  const draft = s.chatDraft || '';
  const lateJobs = {};
  lateRows.forEach((r) => { lateJobs[r.job] = true; });
  const attn = lateRows.map((r) => item(r, dueState('editDue', r) === 'late' ? 'Edit was due ' + r.editDue : 'Thumbnail was due ' + r.thumbDue, 'Late', solid('red')))
    .concat(pend.filter((r) => !lateJobs[r.job]).map((r) => item(r, 'Sponsor approval pending' + (r.sponsor ? ', ' + r.sponsor : ''), 'Pending', solid('amber'))))
    .slice(0, 5);
  const chat = {
    groups: groups, noHistory: groups.length === 0,
    onSearch: (e) => set({ chatQ: e && e.target ? e.target.value : '' }),
    newChat: () => set({ chatId: '', chatDraft: '' }),
    isEmpty: !curId, hasMsgs: !!curId, msgs: msgs,
    subtitle: curId ? chats[curId].title : 'Your studio assistant',
    greeting: (hour < 12 ? 'Good morning, ' : hour < 18 ? 'Good afternoon, ' : 'Good evening, ') + firstName + '.',
    sub: AI
      ? 'Ask about projects, deadlines, approvals or what to post next, or how to use the board. ' + AI.providerName + ' answers from the board data for your view' + (AI.web ? ' and can search the web.' : '.')
      : 'Ask about projects, deadlines, approvals or what to post next. Answers use the board data for your view.',
    cards: kcards, quick: quick, attn: attn, hasAttn: attn.length > 0,
    placeholder: 'Ask anything about your projects',
    draft: draft,
    rows: Math.min(8, Math.max(1, draft.split('\n').length)),
    onDraft: (e) => set({ chatDraft: e && e.target ? e.target.value : '' }),
    // Enter sends, Shift+Enter adds a line (not while an IME is composing).
    onKey: (e) => { if (e && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { if (e.preventDefault) e.preventDefault(); send(e.target ? e.target.value : null); } },
    send: () => { if (dictation) dictation.stop(); send(); },
    stop: () => { if (stopper) stopper.abort(); },
    // app: composer model picker, Fast / Think toggle and the AI settings dialog behind the header gear
    picker: {
      providers: aiProviders, provider: aiProvider, model: aiModel, admin: !!(D.assistant && D.assistant.admin),
      listModels: (id) => A.listModels(id, ''),
      pick: (provider, model) => { const v = AI && provider === AI.provider && model === AI.model ? null : { provider, model }; lsSet('fb.ai.pick', v ? JSON.stringify(v) : ''); set({ aiPick: v }); },
      scope: 'Board data  ·  ' + (role === 'admin' ? 'All projects' : c.scopeName),
      scopeTitle: AI ? 'Answers use board data for ' + (role === 'admin' ? 'all projects' : c.scopeName) : 'Quick answers from board data. Full AI answers turn on when a Super Admin connects a model.'
    },
    hasPicker: !!AI && aiProviders.length > 0,
    modeCtl: { mode: aiMode, set: setMode },
    hasMode: !!AI,
    settings: {
      open: !!s.aiSettings, show: () => set({ aiSettings: true }), close: () => set({ aiSettings: false }), A: A, mode: aiMode, setMode: setMode,
      onChanged: () => { forgetAssistantInfo(); set({ aiOff: false }); A.reload(); }
    },
    // app: Dictate uses the browser's speech recognition and appends what it hears to the draft.
    dictating: !!s.dictating,
    dictateLabel: s.dictating ? 'Stop dictating' : 'Dictate',
    dictate: () => {
      if (dictation) { dictation.stop(); return; }
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) { A.toast('Dictation is not available in this browser. Try Chrome, Edge or Safari.'); return; }
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = navigator.language || 'en-US';
      rec.onresult = (e) => {
        let heard = '';
        for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) heard += e.results[i][0].transcript;
        if (heard.trim()) set((cur) => ({ chatDraft: ((cur.chatDraft || '').trim() + ' ' + heard.trim()).trim() }));
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') A.toast('Allow microphone access to dictate.');
        else if (e.error !== 'no-speech' && e.error !== 'aborted') A.toast('Dictation stopped (' + e.error + ').');
      };
      rec.onend = () => { if (dictation === rec) dictation = null; set({ dictating: false }); };
      dictation = rec;
      try { rec.start(); set({ dictating: true }); } catch { dictation = null; A.toast('Could not start dictation.'); }
    },
    scope: (AI ? AI.providerName + ' ' + AI.model : 'Board data') + '  ·  ' + (role === 'admin' ? 'All projects' : c.scopeName),
    scopeTitle: AI ? 'Answers come from ' + AI.providerName + ' (' + AI.model + ') using board data for your view' : 'Quick answers from board data. Full AI answers turn on when a Super Admin connects a model.',
    busy: !!(curId && chats[curId].pending),
    scopeChip: 'display: inline-flex; align-items: center; gap: 8px; min-height: 32px; padding: 0 12px; border-radius: 999px; background: var(--chip); font-size: 13px; font-weight: 600; color: var(--ink-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0;',
    scopeDot: 'width: 8px; height: 8px; flex: none; border-radius: 999px; background: ' + solid('green')[0] + ';',
    composerStyle: 'position: relative; width: 100%; max-width: 760px; box-sizing: border-box; display: flex; flex-direction: column; gap: 8px; padding: 14px 12px 10px 18px; border: 1px solid var(--border); border-radius: 22px; background: var(--surface); box-shadow: 0 1px 2px rgba(0,0,0,0.04), 0 16px 40px rgba(0,0,0,0.08);',
    inputStyle: 'display: block; width: 100%; min-height: 40px; max-height: 220px; overflow-y: auto; box-sizing: border-box; padding: 8px 0 0; border: 0; background: transparent; font-size: 16px; color: var(--ink); resize: none;',
    iconBtn: 'width: 40px; height: 40px; flex: none; border: 0; border-radius: 12px; background: transparent; color: var(--muted-2); display: inline-flex; align-items: center; justify-content: center; cursor: pointer;',
    micBtn: 'width: 40px; height: 40px; flex: none; border: 0; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; ' + (s.dictating ? 'background: var(--red-soft); color: var(--red-ink);' : 'background: transparent; color: var(--muted-2);'),
    stopBtn: 'width: 40px; height: 40px; flex: none; border: 0; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; background: var(--inv); color: var(--inv-ink);',
    sendBtn: 'width: 40px; height: 40px; flex: none; border: 0; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; background: ' + (draft ? 'var(--inv)' : 'var(--chip-2)') + '; color: ' + (draft ? 'var(--inv-ink)' : 'var(--ink-3)') + ';',
    markSm: 'width: 32px; height: 32px; flex: none; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; background: var(--inv); color: var(--inv-ink);',
    markLg: 'width: 64px; height: 64px; border-radius: 20px; display: inline-flex; align-items: center; justify-content: center; background: var(--inv); color: var(--inv-ink); box-shadow: 0 0 0 8px var(--chip-2);',
    qaStyle: 'display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 10px 14px; box-sizing: border-box; border: 1px solid var(--line-3); border-radius: 16px; background: var(--surface); cursor: pointer; letter-spacing: normal;'
  };

  // ---------- Notifications & Activity ----------
  const IV = c.ideas;
  const visibleIdea = {};
  IV.visible.forEach((i) => { visibleIdea[i.id] = true; });
  const NT = { mention: ['Mention', 'violet'], status: ['Status', 'blue'], approval: ['Approval', 'green'], deadline: ['Deadline', 'red'], assign: ['Assignment', 'amber'], idea: ['Idea', 'coral'], comment: ['Comment', 'blue'] };
  const nRead = s.nRead || {};
  const nList = D.notifications.filter((n) => NT[n.event] && (!isSponsor || !n.project_id || scopedId[n.project_id] || n.idea_id)).map((n) => ({
    id: n.id, g: dayGroup(n.created_at, now) === 'today' ? 'Today' : 'Earlier', type: n.event, who: whoOf(n.actor_id, n.actor_label),
    whoRaw: n.actor_label, text: n.text, target: n.target_label, quote: n.quote || '', time: relTime(n.created_at, now),
    isUnread: !n.read_at && !nRead[n.id], idea: !!n.idea_id, ideaId: n.idea_id, projectId: n.project_id
  }));
  const unread = nList.filter((n) => n.isUnread).length;
  const nTab = s.nTab || 'all';
  const nShown = nList.filter((n) => nTab === 'all' || (nTab === 'unread' ? n.isUnread : n.type === nTab));
  const nTabs = [['all', 'All', nList.length], ['unread', 'Unread', unread]].concat(Object.keys(NT).map((k) => [k, { mention: 'Mentions', status: 'Status', approval: 'Approvals', deadline: 'Deadlines', assign: 'Assignments', idea: 'Ideas', comment: 'Comments' }[k], nList.filter((n) => n.type === k).length]).filter((t) => t[2] > 0)).map((t) => tab(t[1], t[2], nTab === t[0], () => set({ nTab: t[0] })));
  const openIdea = (id) => () => set({ nav: 'ideas', ideaOpen: id || '', iStatus: 'all', iType: 'all', iBrand: 'all', iq: '', ideaEdit: null });
  const avatarFor = (w, size) => 'width: ' + size + 'px; height: ' + size + 'px; border-radius: 999px; flex: none; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: #FFFFFF; background: ' + (w === 'Automation' ? '#3A3B40' : actColor(w)) + ';';
  const jobOf = (pid) => (rowById[pid] || {}).job || '';
  const nOpen = (n) => {
    if (n.isUnread) { set({ nRead: Object.assign({}, nRead, { [n.id]: true }) }); A.markRead([n.id]); }
    if (n.idea) set({ nav: 'ideas', ideaOpen: n.ideaId || '', iStatus: 'all', iType: 'all', iBrand: 'all', iq: '', ideaEdit: null });
    else set({ nav: 'projects', openJob: jobOf(n.projectId), dTab: (n.type === 'mention' || n.type === 'approval' || n.type === 'comment') ? 'comments' : 'overview', draft: '', menu: '' });
  };
  const nGroups = ['Today', 'Earlier'].map((g) => ({
    title: g,
    items: nShown.filter((n) => n.g === g).map((n, i) => ({
      who: n.who, text: n.text, target: n.target, time: n.time, quote: n.quote, hasQuote: !!n.quote, unread: n.isUnread,
      typeLabel: NT[n.type][0], typeStyle: hardBlock(solid(NT[n.type][1]), 22) + ' font-size: 11px; padding: 0 8px;',
      initials: n.who.slice(0, 1), avatarStyle: avatarFor(n.who, 32),
      dotStyle: 'width: 8px; height: 8px; margin-top: 12px; border-radius: 999px; flex: none; background: ' + (n.isUnread ? '#E0567F' : 'transparent') + ';',
      liStyle: i ? 'border-top: 1px solid var(--line);' : '',
      btnStyle: 'display: flex; align-items: flex-start; gap: 12px; width: 100%; padding: 14px 16px 14px 12px; box-sizing: border-box; border: 0; background: transparent; text-align: left; cursor: pointer; letter-spacing: normal; line-height: 1.4;',
      open: () => nOpen(n)
    }))
  })).filter((g) => g.items.length > 0);
  // Live pop-up banners (components/studio/NotificationBanners.jsx). Studio.jsx queues the ids of notifications that
  // arrive while the board is open; one that has been read since, here or in another tab, drops out.
  const dropBanner = (id) => set((p) => ({ banners: (p.banners || []).filter((x) => x !== id) }));
  const banners = (s.banners || []).map((id) => nList.find((n) => n.id === id)).filter((n) => n && n.isUnread).map((n) => ({
    id: n.id, who: n.who, text: n.text, target: n.target, quote: n.quote,
    typeLabel: NT[n.type][0], typeStyle: hardBlock(solid(NT[n.type][1]), 22) + ' font-size: 11px; padding: 0 8px;',
    initials: n.who.slice(0, 1), avatarStyle: avatarFor(n.who, 32),
    open: () => { dropBanner(n.id); nOpen(n); }, dismiss: () => dropBanner(n.id)
  }));

  const ACAT = { project: ['Project', 'blue'], idea: ['Idea', 'coral'], approval: ['Approval', 'green'] };
  const acts = D.activity.filter((l) => (l.idea_id ? visibleIdea[l.idea_id] : (l.project_id && scopedId[l.project_id] && (l.category === 'project' || l.category === 'approval'))))
    .map((l) => ({ who: whoOf(l.actor_id, l.actor_label), text: l.action, target: l.target_label, time: relTime(l.created_at, now), today: dayGroup(l.created_at, now) === 'today',
      cat: l.idea_id ? 'idea' : (l.category === 'approval' ? 'approval' : 'project'), projectId: l.project_id, ideaId: l.idea_id }));
  const actGroups = [['Today', true], ['Earlier', false]].map((g) => ({
    title: g[0],
    items: acts.filter((a) => a.today === g[1]).map((a, i) => ({
      who: a.who, text: a.text, target: a.target, time: a.time,
      initials: a.who.slice(0, 1), avatarStyle: avatarFor(a.who, 28),
      cat: ACAT[a.cat][0], catStyle: hardBlock(solid(ACAT[a.cat][1]), 22) + ' font-size: 11px; padding: 0 8px; flex: none;',
      liStyle: i ? 'border-top: 1px solid var(--line);' : '',
      btnStyle: 'display: flex; align-items: center; gap: 12px; width: 100%; min-height: 60px; padding: 10px 16px; box-sizing: border-box; border: 0; background: transparent; text-align: left; cursor: pointer; letter-spacing: normal; line-height: 1.4;',
      open: a.cat === 'idea' ? openIdea(a.ideaId) : openProj(jobOf(a.projectId))
    }))
  })).filter((g) => g.items.length > 0);
  // Messages from connected tools: Slack, and Buffer comments/DMs (source 'buffer', kind comment | message) once its API
  // shares them. Internal roles only; load.js leaves D.inbox empty for sponsors.
  const showMsgs = !isSponsor;
  const SRC = { slack: ['Slack', 'violet'], buffer: ['Buffer', 'blue'] };
  const MKIND = { mention: 'Mention', dm: 'Direct message', comment: 'Comment' };
  const mRead = s.mRead || {};
  const safeImg = (u) => (/^https:\/\/[^\s"'();\\]+$/.test(u || '') ? u : '');
  const mList = (showMsgs ? D.inbox || [] : []).map((x) => ({
    id: x.id, src: SRC[x.source] ? x.source : 'slack', kind: x.kind, chan: String(x.channel_label || '').replace(/ · thread$/, ''), label: x.channel_label || '',
    who: x.author_name || 'Someone', avatar: safeImg(x.author_avatar_url), text: x.text || '', url: x.url || '', at: x.occurred_at, isUnread: !x.read && !mRead[x.id]
  }));
  const mUnread = mList.filter((m) => m.isUnread).length;
  const markMsgs = (ids) => { if (!ids.length) return; const r = Object.assign({}, mRead); ids.forEach((id) => { r[id] = true; }); set({ mRead: r }); A.markInboxRead(ids); };
  const mKey = (m) => m.src + ':' + m.chan;
  const isMention = (m) => m.kind === 'mention' || m.kind === 'dm' || (m.src === 'buffer' && m.kind === 'message');
  const kindOf = (m) => (m.src === 'buffer' && m.kind === 'message' ? 'Direct message' : MKIND[m.kind] || '');
  const mf = s.mFilter || 'all';
  const mShown = mList.filter((m) => mf === 'all' || (mf === 'unread' ? m.isUnread : mf === 'mention' ? isMention(m) : mf.indexOf('src:') === 0 ? m.src === mf.slice(4) : mKey(m) === mf.slice(3)));
  const mChans = [];
  mList.forEach((m) => { if (mChans.indexOf(mKey(m)) < 0) mChans.push(mKey(m)); });
  const mTabs = [['all', 'All', mList.length], ['unread', 'Unread', mUnread], ['mention', 'Mentions', mList.filter(isMention).length]]
    .concat(Object.keys(SRC).map((k) => ['src:' + k, SRC[k][0], mList.filter((m) => m.src === k).length]))
    .concat(mChans.map((k) => ['ch:' + k, k.slice(k.indexOf(':') + 1) || 'Other', mList.filter((m) => mKey(m) === k).length]))
    .filter((t, i) => i < 2 || t[2] > 0)
    .map((t) => tab(t[1], t[2], mf === t[0], () => set({ mFilter: t[0] })));
  const mGroups = ['Today', 'Earlier'].map((g) => ({
    title: g,
    items: mShown.filter((m) => (dayGroup(m.at, now) === 'today') === (g === 'Today')).map((m, i) => ({
      who: m.who, text: m.text, chan: m.label, time: relTime(m.at, now), unread: m.isUnread,
      initials: m.avatar ? '' : m.who.slice(0, 1),
      avatarStyle: m.avatar ? 'width: 32px; height: 32px; border-radius: 999px; flex: none; background: var(--chip-2) center / cover no-repeat url("' + m.avatar + '");' : avatarFor(m.who, 32),
      srcLabel: SRC[m.src][0], srcStyle: hardBlock(solid(SRC[m.src][1]), 22) + ' font-size: 11px; padding: 0 8px;',
      hasKind: !!kindOf(m), kindLabel: kindOf(m), kindStyle: hardBlock(null, 22) + ' font-size: 11px; padding: 0 8px;',
      dotStyle: 'width: 8px; height: 8px; margin-top: 12px; border-radius: 999px; flex: none; background: ' + (m.isUnread ? '#E0567F' : 'transparent') + ';',
      liStyle: 'position: relative; display: flex; align-items: flex-start; gap: 12px; padding: 14px 16px 14px 12px;' + (i ? ' border-top: 1px solid var(--line);' : ''),
      hasUrl: !!m.url, url: m.url, openLabel: m.src === 'buffer' ? 'Open post' : 'Open in ' + SRC[m.src][0], open: () => { if (m.isUnread) markMsgs([m.id]); },
      markRead: () => markMsgs([m.id]),
      linkStyle: 'display: inline-flex; align-items: center; gap: 6px; min-height: 32px; font-size: 13px; font-weight: 600; color: var(--link); text-decoration: underline; text-underline-offset: 3px;',
      readStyle: 'min-height: 32px; padding: 0 10px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--ink-3); font-size: 12px; cursor: pointer;'
    }))
  })).filter((g) => g.items.length > 0);
  const msg = {
    tabs: mTabs, groups: mGroups, empty: mGroups.length === 0,
    unread: mUnread, markAll: () => markMsgs(mList.filter((m) => m.isUnread).map((m) => m.id)),
    emptyText: mList.length ? 'Nothing here with this filter.' : role === 'admin' ? 'No messages yet. Connect Slack in Workspace Settings to bring channel messages and mentions here.' : 'No messages yet. A Super Admin can connect Slack to bring messages here.',
    // Buffer is connected but its API has no comments or DMs to read (see providers/buffer.ts); say so where admins look.
    hasNote: role === 'admin' && (D.integrations || []).some((g) => g.provider === 'buffer' && g.status === 'connected') && !mList.some((m) => m.src === 'buffer'),
    note: 'Buffer is connected, but its API does not share comments or DMs yet, so they stay in Buffer.',
    canConnect: !mList.length && role === 'admin', goConnect: () => set({ nav: 'workspace', wsTab: 'integ' })
  };
  const naTab = s.naTab === 'msgs' && !showMsgs ? 'notif' : s.naTab || 'notif';
  const modeBtn = (on) => 'min-height: 36px; padding: 0 12px 0 14px; border: 0; border-radius: 10px; display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; ' + (on ? 'background: var(--surface); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,0.06), 0 4px 12px rgba(0,0,0,0.06);' : 'background: transparent; color: var(--muted);');
  const nt = {
    modes: [['notif', 'Notifications', unread], ['activity', 'Activity', acts.length]].concat(showMsgs ? [['msgs', 'Messages', mUnread]] : []).map((m) => ({ label: m[1], count: String(m[2]), badge: GRAYP, selected: naTab === m[0] ? 'true' : 'false', pick: () => set({ naTab: m[0] }), style: modeBtn(naTab === m[0]) })),
    isNotif: naTab === 'notif', isActivity: naTab === 'activity', isMsgs: naTab === 'msgs', msg: msg,
    // Phone Inbox: the unread total and "Mark read" for every unread notification at once.
    unread: unread, filter: nTab,
    markAll: () => {
      const ids = nList.filter((n) => n.isUnread).map((n) => n.id);
      if (!ids.length) return;
      const r = Object.assign({}, nRead);
      ids.forEach((id) => { r[id] = true; });
      set({ nRead: r });
      // In batches: the ids travel in the request URL.
      for (let k = 0; k < ids.length; k += 100) A.markRead(ids.slice(k, k + 100));
    },
    tabs: nTabs, groups: nGroups, empty: nGroups.length === 0,
    banners: banners, bannersMore: () => set({ nav: 'alerts', naTab: 'notif', nTab: 'unread', banners: [], openJob: '', menu: '' }),
    actGroups: actGroups, actEmpty: actGroups.length === 0,
    actNote: role === 'admin' ? 'Changes on projects and ideas across the workspace.' : isSponsor ? 'Updates on ' + acctName + ' projects and ideas.' : 'Changes on the projects and ideas you are assigned to.',
    showAudit: role === 'admin', goLogs: () => set({ nav: 'logs' })
  };

  // ---------- Content ----------
  const CONTENT_PLATFORMS = [['youtube', 'YouTube'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['facebook', 'Facebook'], ['linkedin', 'LinkedIn'], ['x', 'X'], ['threads', 'Threads'], ['other', 'Other']];
  const PLAT = Object.fromEntries(CONTENT_PLATFORMS);
  const ytIdOf = (u) => { const m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/.exec(String(u || '')); return m ? m[1] : ''; };
  const ytThumbOf = (u) => { const id = ytIdOf(u); return id ? 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg' : ''; };
  // Manual cards use the idea banner: channel color (else the content type's) + hook, image only, or image + hook.
  const lumOf = (h) => { const x = String(h || '#5F5F5F').replace('#', ''); const v = [0, 2, 4].map((k) => parseInt(x.substr(k, 2), 16) / 255).map((u) => (u <= 0.03928 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4))); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const bannerBg = (channelId, typeId) => {
    const ch = D.channels.find((x) => x.id === channelId), ty = D.types.find((x) => x.id === typeId);
    return (ch && /^#[0-9A-Fa-f]{6}$/.test(ch.color || '') ? ch.color : '') || (ty && TYPEFILL[ty.label] ? TYPEFILL[ty.label][0] : '') || '#5F5F5F';
  };
  const hookBits = (img, size) => ({
    hookStyle: 'position: relative; max-width: 86%; font-family: var(--font-title); font-weight: 900; font-size: ' + size + 'px; line-height: 1.05; letter-spacing: -0.03em; text-transform: uppercase;' + (img ? ' text-shadow: 0 2px 12px rgba(0,0,0,0.35);' : ''),
    hiStyle: 'padding: 0 6px; background: #FFE14D; color: #111111; text-shadow: none; -webkit-box-decoration-break: clone; box-decoration-break: clone;'
  });
  const splitHk = (h) => { const w = String(h || '').trim().split(/\s+/); return [w[0] || '', w.slice(1).join(' ')]; };
  const DOTC = dark ? { 'Done': '#3FCF73', 'Drafted': '#5B8BFF', 'Ongoing': '#F5B83D', 'Not Yet': '#4A4C52' } : { 'Done': '#3DB46D', 'Drafted': '#4C7CF0', 'Ongoing': '#E0A526', 'Not Yet': '#C4C4C4' };
  // YouTube sync (youtube_videos): real thumbnails and public stats. A board project matches by its video ID.
  const connections = D.reportingConnections ?? D.integrations ?? [];
  const ytInteg = connections.find((g) => g.provider === 'youtube') || null;
  const ytOn = !!ytInteg && ytInteg.status === 'connected';
  const ytVids = D.youtube || [];
  const ytOf = {};
  ytVids.forEach((v) => { if (v.project_id && !ytOf[v.project_id]) ytOf[v.project_id] = v; });
  const ytChannel = (v) => { const t = String(v.channel_title || '').toLowerCase(); const m = D.channels.find((x) => x.youtube_channel_id && x.youtube_channel_id === v.channel_id) || D.channels.find((x) => x.name.toLowerCase() === t); return m ? m.name : v.channel_title || ''; };
  const ytDay = (ts) => (ts ? TODAY - Math.round((startOfDay(now) - startOfDay(new Date(ts))) / 86400000) : null);
  const ytDate = (ts) => { if (!ts) return ''; const d = new Date(ts); return MONTHS[d.getMonth()] + ' ' + d.getDate() + (d.getFullYear() !== now.getFullYear() ? ', ' + d.getFullYear() : ''); };
  const ytDur = (n) => { const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), sec = n % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0'); };
  const watchUrl = (v) => 'https://www.youtube.com/watch?v=' + v.video_id;
  const num = (v) => (v === null || v === undefined ? null : Number(v));
  const ytM = (v) => ({ views: num(v.views), likes: num(v.likes), comments: num(v.comments) });
  const mOf = (id) => { if (ytOf[id]) return ytM(ytOf[id]); const m = metricOf[id]; return m ? { views: num(m.views), likes: num(m.likes), comments: null } : null; };
  const distOf = (r) => ({ clipping: r.clipping || 'Not Yet', newsletter: r.newsletter || 'Not Yet', community: r.community || 'Not Yet', distribute: r.distribute || 'Not Yet' });
  const toC = (r, onBoard) => {
    const v = ytOf[r.id] || null;
    // Keep the canonical year; labels are only for display.
    const day = v ? ytDay(v.published_at) : r.iso?.pub ? ytDay(r.iso.pub + 'T12:00:00') : null;
    return { id: r.id, title: r.title, channel: r.channel || (v ? ytChannel(v) : ''), type: r.type, pub: v ? ytDate(v.published_at) : r.pub, day: day, live: r.status === 'Live' || (!!v && v.live_status !== 'upcoming'), m: mOf(r.id), dist: distOf(r), job: onBoard ? r.job : '', linkUrl: v ? watchUrl(v) : r.linkUrl, yt: v };
  };
  const boardC = scoped.filter((r) => r.status === 'Live' || r.status === 'Scheduled').map((r) => toC(r, true));
  const catC = c.catalogRows.map((r) => toC(r, false));
  // Synced videos not already shown through a board or catalog project. A matched project elsewhere on the board keeps its Open project button.
  const seenP = {};
  boardC.concat(catC).forEach((x) => { seenP[x.id] = true; });
  const ytC = ytVids.filter((v) => !(v.project_id && seenP[v.project_id])).map((v) => {
    const r = v.project_id ? rowById[v.project_id] || null : null;
    return { id: v.project_id || 'yt:' + v.video_id, title: v.title, channel: r && r.channel ? r.channel : ytChannel(v), type: r ? r.type : '', pub: ytDate(v.published_at), day: ytDay(v.published_at), live: v.live_status !== 'upcoming', m: ytM(v), dist: r ? distOf(r) : null, job: r ? r.job : '', linkUrl: watchUrl(v), yt: v };
  });
  // Cards added by hand (content_entries): posts no sync brings in, with stats typed in. Internal roles only.
  const canAddContent = !isSponsor && (role === 'admin' || me.perms.has('projects:edit'));
  const manC = isSponsor ? [] : (D.contentEntries || []).map((e) => {
    const r = e.project_id ? rowById[e.project_id] || null : null;
    const ch = D.channels.find((x) => x.id === e.channel_id), ty = D.types.find((x) => x.id === e.content_type_id);
    const mode = e.cover_mode || 'hook';
    const pic = mode !== 'hook' ? e.coverUrl || e.thumbnail_url || ytThumbOf(e.url) : '';
    const has = e.views != null || e.likes != null || e.comments != null;
    return {
      id: 'm:' + e.id, title: e.title, channel: ch ? ch.name : '', type: ty ? ty.label : '', pub: e.published_on ? ytDate(e.published_on + 'T12:00:00') : 'no date',
      day: e.published_on ? ytDay(e.published_on + 'T12:00:00') : null, live: e.status === 'published', draft: e.status === 'draft',
      m: has ? { views: e.views == null ? null : Number(e.views), likes: num(e.likes), comments: num(e.comments) } : null,
      dist: null, job: r ? r.job : '', linkUrl: e.url || '', yt: null,
      manual: e, platform: PLAT[e.platform] || 'Other', img: pic,
      banner: { bg: bannerBg(e.channel_id, e.content_type_id), hook: mode !== 'image' || !pic ? e.hook || '' : '', img: pic }
    };
  });
  // Buffer sync (buffer_channels, buffer_posts): sent social posts with Buffer's normalized metrics, as library
  // cards and in the Social view. Buffer refreshes metrics daily; a metric the network did not report is null, not zero.
  const bfInteg = connections.find((g) => g.provider === 'buffer') || null;
  const bfOn = !!bfInteg && bfInteg.status === 'connected';
  const BF = D.buffer || { channels: [], posts: [] };
  const cView = !isSponsor && s.cView === 'social' ? 'social' : 'all';
  const SVC = { instagram: 'Instagram', tiktok: 'TikTok', linkedin: 'LinkedIn', twitter: 'X', facebook: 'Facebook', youtube: 'YouTube', threads: 'Threads', bluesky: 'Bluesky', pinterest: 'Pinterest', mastodon: 'Mastodon', googlebusiness: 'Google Business', substack: 'Substack', startPage: 'Start Page', whatsapp: 'WhatsApp' };
  const svc = (k) => SVC[k] || k || 'Social';
  const bfCh = {};
  BF.channels.forEach((x) => { bfCh[x.channel_id] = x; });
  const bfName = (x) => (x ? x.display_name || x.name || svc(x.service) : 'Removed channel');
  const sCh = s.sCh && bfCh[s.sCh] ? s.sCh : 'all';
  const nz = (v) => (v === null || v === undefined ? null : Number(v));
  const audienceMetrics = [['views', 'Views'], ['impressions', 'Impressions'], ['reach', 'Reach']];
  const sumReported = (values) => values.filter(v => v != null).reduce((total, v) => (total ?? 0) + Number(v), null);
  const engOf = (p) => sumReported(['reactions', 'comments', 'shares', 'reposts', 'saves'].map(k => p[k]));
  const hasM = (p) => audienceMetrics.some(([k]) => p[k] != null) || engOf(p) != null || p.clicks != null;
  const sentAt = (p) => p.sent_at || p.due_at || p.created_at;
  const recent = (p) => now.getTime() - new Date(sentAt(p)).getTime() <= 30 * 86400000;
  // Posts from connected sources (Buffer) as library cards, next to the videos. Only sent posts sync, so each is published.
  const bfC = isSponsor ? [] : BF.posts.map((p) => {
    const ch = bfCh[p.channel_id] || null, when = sentAt(p), text = String(p.text || '').trim().replace(/\s+/g, ' ');
    return {
      id: 'bf:' + p.post_id, title: text ? (text.length > 110 ? text.slice(0, 107).trimEnd() + '…' : text) : '(No text)', channel: bfName(ch), type: svc(p.service),
      pub: when ? ytDate(when) : 'no date', day: when ? ytDay(when) : null, live: true,
      m: hasM(p) ? { views: nz(p.views), impressions: nz(p.impressions), reach: nz(p.reach), likes: nz(p.reactions), comments: nz(p.comments) } : null,
      dist: null, job: '', linkUrl: safeImg(p.external_link), yt: null, img: safeImg(p.thumbnail_url), social: p, platform: svc(p.service)
    };
  });
  const allC = boardC.concat(catC, ytC, manC, bfC).sort((a, b) => (b.day === null ? -1e9 : b.day) - (a.day === null ? -1e9 : a.day));
  const cTab = s.cTab || 'all';
  const cCh = s.cCh || 'all';
  const inTab = (x) => cTab === 'all' || (cTab === 'social' ? !!x.social : x.type === cTab);
  const cShown = allC.filter((x) => inTab(x) && (cCh === 'all' || x.channel === cCh));
  const cTabs = [['all', 'All', null]].concat(D.types.map((x) => [x.label, x.label, x.label]), bfC.length ? [['social', 'Social posts', null]] : []).map((t) => Object.assign(tab(t[1], t[0] === 'all' ? allC.length : t[0] === 'social' ? bfC.length : allC.filter((x) => x.type === t[0]).length, cTab === t[0], () => set({ cTab: t[0] })), { swatch: t[2] ? 'width: 10px; height: 10px; flex: none; background: ' + TYPEFILL[t[2]][0] + ';' : 'display: none;' }));
  const cnt = (n) => (n === null ? '–' : fmtCount(n));
  const cCap = s.cCap || 60;
  const items = cShown.slice(0, cCap).map((x) => {
    const f = TYPEFILL[x.type] || ['#6B6B6B', '#FFFFFF'];
    const v = x.yt;
    const st = x.draft ? 'Draft' : v && v.live_status === 'live' ? 'Live now' : v && v.live_status === 'upcoming' ? 'Upcoming' : x.live ? (x.job ? 'Live' : 'Published') : 'Scheduled';
    const logo = x.manual ? x.platform : x.social ? x.social.service : '';
    const cardMetrics = x.social ? audienceMetrics.filter(([key]) => x.m?.[key] != null) : [['views', 'Views']];
    const img = v && v.thumbnail_url ? v.thumbnail_url : x.img || '';
    const bn = x.banner || null;
    const hk = bn && bn.hook ? splitHk(bn.hook) : null;
    const bnInk = bn ? (bn.img || lumOf(bn.bg) <= 0.4 ? '#FFFFFF' : '#111111') : '';
    return {
      title: x.title, type: x.type, thumbText: img || hk ? '' : x.title,
      hasHook: !!hk, hookHi: hk ? hk[0] : '', hookRest: hk ? hk[1] : '', hookStyle: hookBits(!!img, 26).hookStyle, hiStyle: hookBits(!!img, 26).hiStyle,
      hasImg: !!img, img: img, hasDur: !!(v && v.duration_seconds), dur: v ? ytDur(v.duration_seconds) : '',
      durStyle: 'position: absolute; right: 12px; bottom: 12px; display: inline-flex; align-items: center; height: 22px; padding: 0 6px; font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; background: rgba(0,0,0,0.8); color: #FFFFFF;',
      metaLogo: logo, meta: [x.manual ? x.platform : '', x.channel, (x.draft ? 'Draft · not scheduled' : (x.live ? 'Published ' : 'Scheduled for ') + x.pub)].filter(Boolean).join('  ·  '),
      thumbStyle: 'position: relative; aspect-ratio: 16 / 9; display: flex; flex-direction: column; justify-content: flex-end; padding: 44px 16px 16px; box-sizing: border-box; overflow: hidden; background: ' + (bn ? bn.bg : f[0]) + '; color: ' + (bn ? bnInk : f[1]) + ';',
      typeStyle: x.type ? 'position: absolute; top: 12px; left: 12px; display: inline-flex; align-items: center; height: 22px; padding: 0 8px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; background: ' + f[1] + '; color: ' + f[0] + ';' : 'display: none;',
      state: st,
      stateStyle: 'position: absolute; top: 12px; right: 12px; display: inline-flex; align-items: center; height: 22px; padding: 0 8px; font-size: 11px; font-weight: 700; background: var(--surface); color: var(--ink);',
      hasMetrics: !!x.m, noMetrics: !x.m,
      metrics: x.m ? cardMetrics.concat([['likes', 'Likes'], ['comments', 'Comments']]).map(([key, label]) => ({ label, value: cnt(x.m[key]) })) : [],
      pendingText: x.draft ? 'Content draft. Review the notes, then publish through your channel or a project’s Social post controls.' : x.social ? 'No metrics from ' + x.platform + ' yet. Buffer pulls them about once a day.' : x.manual ? (canAddContent ? 'No stats yet. Edit the card to add views, likes and comments.' : 'No stats entered yet.') : x.live && ytOn ? 'Published ' + x.pub + '. Add the YouTube link to the project to pull its stats.' : (x.live ? 'Published ' : 'Goes live ') + x.pub + '. Metrics show up 24 hours after publish.',
      dist: x.dist ? [['clipping', 'Clipping'], ['newsletter', 'Newsletter'], ['community', 'Community'], ['distribute', 'Distribute']].map((d) => ({ label: d[1], state: ': ' + x.dist[d[0]], dotStyle: 'width: 8px; height: 8px; border-radius: 999px; flex: none; background: ' + (DOTC[x.dist[d[0]]] || '#C4C4C4') + ';' })) : [],
      linkLogo: logo || (x.live || v ? 'youtube' : ''), linkText: x.manual || x.social ? 'Open on ' + x.platform : x.live || v ? 'Watch on YouTube' : 'Preview draft', href: x.linkUrl || '', hasLink: !!x.linkUrl,
      canEdit: !!x.manual && canAddContent, edit: x.manual ? () => openCm(x.manual) : () => {}, editAria: 'Edit ' + x.title,
      hasProject: !!x.job, open: x.job ? openProj(x.job) : () => {}, aria: 'Open project ' + x.title
    };
  });
  const withM = cShown.filter((x) => x.m);
  const ytChNames = [];
  ytVids.forEach((v) => { const n = ytChannel(v); if (n && !D.channels.some((x) => x.name === n) && ytChNames.indexOf(n) < 0) ytChNames.push(n); });
  const syncedAt = ytOn && ytInteg.last_synced_at ? ytInteg.last_synced_at : null;
  const bfSynced = bfOn && bfInteg.last_synced_at ? bfInteg.last_synced_at : null;
  const bfChNames = [];
  bfC.forEach((x) => { if (x.channel && !D.channels.some((c2) => c2.name === x.channel) && ytChNames.indexOf(x.channel) < 0 && bfChNames.indexOf(x.channel) < 0) bfChNames.push(x.channel); });
  const ct = {
    tabs: cTabs, items: items, empty: items.length === 0,
    canAdd: canAddContent, add: () => openCm(null),
    emptyText: allC.length ? 'Nothing in this view. Try another type or channel.' : role !== 'admin' ? 'No published content synced yet.' : !ytOn && !bfOn ? 'Nothing published yet. Connect YouTube or Buffer in Workspace Settings to pull your posted videos and social posts' + (canAddContent ? ', or use Add content for anything else.' : '.') : !syncedAt && !bfSynced ? 'Nothing here yet. Use Sync now to pull your published videos and posts.' : 'Nothing published in this view yet.',
    more: cShown.length > cCap ? 'Showing the latest ' + cCap + ' of ' + cShown.length + '.' : '', loadMore: () => set({ cCap: cCap + 60 }),
    channels: [['all', 'All channels']].concat(D.channels.map((x) => [x.name, x.name]), ytChNames.map((n) => [n, n]), bfChNames.map((n) => [n, n])).map((o) => ({ value: o[0], label: o[1], on: o[0] === cCh })),
    onChannel: (e) => set({ cCh: e && e.target ? e.target.value : 'all' }),
    linkStyle: 'display: inline-flex; align-items: center; gap: 6px; min-height: 36px; color: var(--link); font-size: 13px; font-weight: 600; text-decoration: underline; text-underline-offset: 3px; white-space: nowrap;',
    openBtn: 'min-height: 36px; margin-left: auto; padding: 0 12px; border: 1px solid var(--border); border-radius: 10px; background: transparent; color: var(--ink-3); font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap;',
    imgStyle: 'position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block;',
    syncNote: [syncedAt ? 'YouTube synced ' + relTime(syncedAt, now) : ytOn ? 'YouTube not synced yet' : 'YouTube not connected', bfOn ? bfSynced ? 'Buffer synced ' + relTime(bfSynced, now) : 'Buffer not synced yet' : ''].filter(Boolean).join('  ·  '),
    syncLabel: !ytOn ? 'Connect YouTube' : s.integBusy === 'youtube:sync' ? 'Syncing…' : 'Sync now',
    syncPick: () => {
      if (!ytOn) { set({ nav: 'workspace', wsTab: 'integ' }); return; }
      if (s.integBusy) return;
      set({ integBusy: 'youtube:sync' });
      A.syncIntegration(ytInteg).then(() => set({ integBusy: '' }));
    }
  };
  const viewRows = withM.filter(x => x.m.views != null);
  const sumViews = sumReported(viewRows.map(x => x.m.views));
  const engRows = withM.filter((x) => x.m.views > 0 && (x.m.likes !== null || x.m.comments !== null));
  const engViews = engRows.reduce((a, x) => a + x.m.views, 0);
  const engPct = engViews ? engRows.reduce((a, x) => a + (x.m.likes || 0) + (x.m.comments || 0), 0) / engViews * 100 : null;

  const bfPct = (v) => (v === null ? '–' : (v < 10 ? v.toFixed(1) : String(Math.round(v))) + '%');
  const roll = (list) => {
    const totals = Object.fromEntries(audienceMetrics.map(([key]) => [key, sumReported(list.map(p => p[key]))]));
    const paired = list.filter(p => p.views > 0 && engOf(p) != null);
    const views = sumReported(paired.map(p => p.views));
    return { ...totals, posts: list.length, eng: sumReported(list.map(engOf)),
      rate: views ? sumReported(paired.map(engOf)) / views * 100 : null };
  };
  const bfShown = BF.posts.filter((p) => sCh === 'all' || p.channel_id === sCh);
  const r30 = roll(bfShown.filter(recent));
  const sTabs = [['all', 'All channels', BF.posts.length]].concat(BF.channels.map((x) => [x.channel_id, bfName(x), BF.posts.filter((p) => p.channel_id === x.channel_id).length, x.service]))
    .map((t) => Object.assign(tab(t[1], t[2], sCh === t[0], () => set({ sCh: t[0] })), { service: t[3] }));
  const MCOL = [['impressions', 'Impressions'], ['views', 'Views'], ['reach', 'Reach'], ['reactions', 'Likes'], ['comments', 'Comments'], ['shares', 'Shares'], ['reposts', 'Reposts'], ['saves', 'Saves'], ['clicks', 'Clicks']];
  const bfChannels = BF.channels.map((x) => {
    const r = roll(BF.posts.filter((p) => p.channel_id === x.channel_id && recent(p)));
    const img = safeImg(x.avatar_url);
    return {
      service: x.service, name: bfName(x), sub: svc(x.service) + (x.name && x.name !== bfName(x) ? '  ·  @' + String(x.name).replace(/^@/, '') : ''),
      initials: img ? '' : bfName(x).slice(0, 1),
      avatarStyle: img ? 'width: 36px; height: 36px; border-radius: 999px; flex: none; background: var(--chip-2) center / cover no-repeat url("' + img + '");' : avatarFor(bfName(x), 36),
      warn: x.is_disconnected ? 'Disconnected in Buffer' : x.is_locked ? 'Locked in Buffer' : '', hasWarn: !!(x.is_disconnected || x.is_locked),
      warnStyle: hardBlock(solid('red'), 22) + ' font-size: 11px; padding: 0 8px; align-self: flex-start;',
      stats: [{ label: 'Posts', value: String(r.posts) }, ...audienceMetrics.map(([key, label]) => ({ label, value: cnt(r[key]) })), { label: 'Engagements', value: cnt(r.eng) }, { label: 'Eng. per view', value: bfPct(r.rate) }],
      pressed: sCh === x.channel_id ? 'true' : 'false', pick: () => set({ sCh: sCh === x.channel_id ? 'all' : x.channel_id }),
      style: 'display: flex; flex-direction: column; gap: 12px; padding: 16px; box-sizing: border-box; border: 1px solid ' + (sCh === x.channel_id ? 'var(--ink)' : 'var(--line)') + '; border-radius: 18px; background: var(--surface); text-align: left; cursor: pointer; letter-spacing: normal; color: var(--ink);'
    };
  });
  const bfCap = s.bfCap || 100;
  const bfItems = bfShown.slice(0, bfCap).map((p, i) => {
    const ch = bfCh[p.channel_id] || null, img = safeImg(p.thumbnail_url), when = sentAt(p);
    const ms = MCOL.filter((k) => nz(p[k[0]]) !== null).map((k) => ({ label: k[1], value: fmtCount(nz(p[k[0]])) }));
    if (nz(p.engagement_rate) !== null) ms.push({ label: 'Eng. rate', value: bfPct(nz(p.engagement_rate)) });
    return {
      service: p.service, text: p.text || '(No text)', hasImg: !!img, img: img,
      meta: bfName(ch) + '  ·  ' + svc(p.service) + (when ? '  ·  ' + ytDate(when) : ''),
      hasMetrics: ms.length > 0, metrics: ms.slice(0, 8),
      pendingText: 'No metrics from ' + svc(p.service) + ' yet. Buffer pulls them about once a day.',
      fresh: p.metrics_updated_at ? 'Metrics updated ' + relTime(p.metrics_updated_at, now).replace(/^(Just|Yesterday|Today)/, (w) => w.toLowerCase()) : '',
      hasUrl: !!safeImg(p.external_link), url: safeImg(p.external_link), openLabel: 'Open on ' + svc(p.service),
      liStyle: 'display: flex; align-items: flex-start; gap: 14px; padding: 16px;' + (i ? ' border-top: 1px solid var(--line);' : '')
    };
  });
  // ---------- Add / edit content card (same layout and parts as New idea) ----------
  const isoToday = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const CM0 = { id: '', title: '', hook: '', platform: 'youtube', status: 'published', date: '', typeId: '', channelId: '', projectId: '', url: '', views: '', likes: '', comments: '', notes: '',
    cover: 'hook', file: null, local: '', fileName: '', keepPath: '', keepUrl: '', removed: false, drag: false, another: false, busy: false, err: '', confirmDel: false };
  const statText = (n) => (n == null ? '' : String(n));
  const openCm = (e) => set({ cm: e ? Object.assign({}, CM0, {
    id: e.id, title: e.title, hook: e.hook || '', platform: e.platform, status: e.status, date: e.published_on || '', typeId: e.content_type_id || '', channelId: e.channel_id || '',
    projectId: e.project_id || '', url: e.url || '', views: statText(e.views), likes: statText(e.likes), comments: statText(e.comments), notes: e.notes || '',
    cover: e.cover_mode || 'hook', keepPath: e.cover_path || '', keepUrl: e.coverUrl || e.thumbnail_url || '', fileName: e.cover_path ? 'Current banner' : ''
  }) : Object.assign({}, CM0, { date: isoToday(), typeId: (D.types[0] || {}).id || '', channelId: (D.channels[0] || {}).id || '' }), ddOpen: '' });
  const targetEntry = s.targetContent && (D.contentEntries || []).find(e=>e.id===s.targetContent);
  const cm = s.cm ? Object.assign({}, CM0, s.cm) : targetEntry ? Object.assign({}, CM0, { id: targetEntry.id, title: targetEntry.title, hook: targetEntry.hook || '', platform: targetEntry.platform, status: targetEntry.status, date: targetEntry.published_on || '', typeId: targetEntry.content_type_id || '', channelId: targetEntry.channel_id || '', notes: targetEntry.notes || '', keepPath: targetEntry.cover_path || '', keepUrl: targetEntry.coverUrl || '', cover: targetEntry.cover_mode || 'hook' }) : null;
  let cmv = null;
  const cmDds = {};
  if (cm) {
    const cset = (p) => set({ cm: Object.assign({}, cm, { err: '', confirmDel: false }, p) });
    const v = (e) => (e && e.target ? e.target.value : '');
    // A whole, non-negative count from "12,400", "12.4k" or "1.2M". Blank is null (not entered); anything else is NaN.
    const count = (x) => { const t = String(x || '').trim().replace(/[,\s]/g, '').toLowerCase(); if (!t) return null; const m = /^(\d+(?:\.\d+)?)([km]?)$/.exec(t); return m ? Math.round(parseFloat(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1)) : NaN; };
    const fileOf = (e) => (e && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) || (e && e.target && e.target.files && e.target.files[0]) || null;
    const take = (e) => {
      const f = fileOf(e);
      if (!f) return cset({ drag: false });
      if (!/^image\//.test(f.type || '')) return cset({ drag: false, err: 'Banners must be an image (JPG, PNG or WebP).' });
      if (f.size > 10 * 1024 * 1024) return cset({ drag: false, err: 'That image is over 10 MB. Pick a smaller one.' });
      let local = '';
      try { local = URL.createObjectURL(f); } catch { local = ''; }
      cset({ file: f, local: local, fileName: f.name, drag: false, removed: false, cover: cm.cover === 'hook' ? 'both' : cm.cover });
    };
    const own = cm.local || (cm.removed ? '' : cm.keepUrl);
    const ytThumb = ytThumbOf(cm.url);
    const pic = cm.cover !== 'hook' ? own || ytThumb : '';
    const bg = bannerBg(cm.channelId, cm.typeId);
    const ink = pic || lumOf(bg) <= 0.4 ? '#FFFFFF' : '#111111';
    const showHook = cm.cover !== 'image' || !pic;
    const hk = splitHk(cm.hook || 'Your hook');
    const hb = hookBits(!!pic, 26);
    const ty = D.types.find((x) => x.id === cm.typeId);
    const chn = D.channels.find((x) => x.id === cm.channelId);
    const tf = ty && TYPEFILL[ty.label] ? TYPEFILL[ty.label] : ['#6B6B6B', '#FFFFFF'];
    const nums = { views: count(cm.views), likes: count(cm.likes), comments: count(cm.comments) };
    const chip = (on, h) => 'display: inline-flex; align-items: center; gap: 6px; min-height: ' + (h || 40) + 'px; padding: 0 ' + (h ? 12 : 14) + 'px; box-sizing: border-box; border-radius: 999px; font-size: ' + (h ? 13 : 14) + 'px; font-weight: 500; letter-spacing: normal; cursor: pointer; ' + (on ? 'background: var(--inv); border: 1px solid var(--inv); color: var(--inv-ink);' : 'background: var(--surface); border: 1px solid var(--border); color: var(--ink-3);');
    const seg = (on) => 'min-height: 38px; padding: 0 14px; border: 0; border-radius: 11px; font-size: 13px; font-weight: 600; letter-spacing: normal; white-space: nowrap; cursor: pointer; ' + (on ? 'background: var(--surface); color: var(--ink); box-shadow: 0 1px 3px rgba(17,17,17,0.12);' : 'background: transparent; color: var(--muted);');
    const box = (on) => 'width: 16px; height: 16px; flex: none; box-sizing: border-box; border-radius: 5px; display: inline-flex; align-items: center; justify-content: center; color: #FFFFFF; ' + (on ? 'background: ' + solid('green')[0] + ';' : 'border: 1.5px solid var(--border-strong);');
    const checksList = [['Title', !!cm.title.trim()], ['Banner hook or image', !!cm.hook.trim() || !!pic], ['Channel', !!cm.channelId], ['Date', !!cm.date], ['Link', !!cm.url.trim()], ['Views', nums.views != null && !Number.isNaN(nums.views)]];
    const done = checksList.filter((x) => x[1]).length;
    const close = () => { if (cm.local) { try { URL.revokeObjectURL(cm.local); } catch { /* already gone */ } } set({ cm: null, targetContent: '' }); };
    const save = () => {
      if (cm.busy) return;
      const title = cm.title.trim();
      if (!title) return cset({ err: 'Give the card a title.' });
      const url = cm.url.trim();
      if (url && !/^https?:\/\/\S+$/i.test(url)) return cset({ err: 'The link should start with https://.' });
      const bad = Object.keys(nums).find((k) => Number.isNaN(nums[k]));
      if (bad) return cset({ err: 'Enter ' + bad + ' as a number, like 12400 or 12.4k.' });
      const row = {
        title: title, hook: cm.hook.trim().slice(0, 24), cover_mode: cm.cover, platform: cm.platform, status: cm.status, published_on: cm.date || null,
        content_type_id: cm.typeId || null, channel_id: cm.channelId || null, project_id: cm.projectId || null, url: url || null,
        views: nums.views, likes: nums.likes, comments: nums.comments, notes: cm.notes.trim()
      };
      // Banner image: a new upload, a removal (Remove, or switching to color + hook), or keep what is there.
      const drop = !cm.file && cm.keepPath && (cm.removed || cm.cover === 'hook');
      const coverArg = cm.file ? { file: cm.file } : drop ? { remove: true } : {};
      cset({ busy: true });
      A.saveContentEntry(cm.id || null, row, coverArg, cm.keepPath || null, (id) => {
        set((cur) => ({ cm: cur.cm ? Object.assign({}, cur.cm, { id }) : null }));
      }).then(() => {
        if (cm.another && !cm.id) {
          set({ cm: Object.assign({}, CM0, { date: cm.date, typeId: cm.typeId, channelId: cm.channelId, platform: cm.platform, status: cm.status, another: true }) });
          A.toast('Added "' + title + '". Add the next one.');
          setTimeout(() => { const el = document.getElementById('cm-title'); if (el) el.focus(); }, 0);
        } else close();
      }).catch((err) => set((cur) => ({ cm: cur.cm ? Object.assign({}, cur.cm, { busy: false, err: err.message || String(err) }) : null })));
    };
    const opt = (list, cur2) => list.map((o) => ({ value: o[0], label: o[1], on: o[0] === cur2 }));
    cmDds.cmChannel = [opt([['', 'No channel']].concat(D.channels.map((x) => [x.id, x.name])), cm.channelId), (e) => cset({ channelId: v(e) }), 'field', 'Channel', 'left', { float: true }];
    cmDds.cmProject = [opt([['', 'No project']].concat(allRows.filter((r) => !r.archived || r.id === cm.projectId).map((r) => [r.id, r.job + '  ·  ' + r.title])), cm.projectId), (e) => cset({ projectId: v(e) }), 'field', 'Project', 'left', { float: true }];
    cmv = {
      isEdit: !!cm.id, heading: cm.id ? 'Edit content' : 'Add content',
      sub: 'Save a draft or record content published/scheduled outside Santos. This card does not send a post to a social network. Leave unknown stats blank.',
      covers: [['hook', 'Brand color + hook'], ['image', 'Image only'], ['both', 'Image + hook']].map((x) => ({ label: x[1], pressed: cm.cover === x[0] ? 'true' : 'false', style: chip(cm.cover === x[0]), pick: () => cset({ cover: x[0] }) })),
      showDrop: cm.cover !== 'hook' && !own, hasImg: cm.cover !== 'hook' && !!own,
      ytNote: cm.cover !== 'hook' && !own && ytThumb ? 'Until you add an image, the banner uses the YouTube thumbnail from the link.' : '',
      canUseYt: cm.cover === 'hook' && !!ytThumb && !own, useYt: () => cset({ cover: 'image' }),
      dropTitle: cm.drag ? 'Drop to set the banner' : 'Drag an image here',
      dropStyle: 'display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 28px 16px; border-radius: 18px; text-align: center; transition: background 0.12s ease, border-color 0.12s ease; ' + (cm.drag ? 'background: var(--hover); border: 2px dashed var(--ink);' : 'background: var(--surface-2); border: 2px dashed var(--border-strong);'),
      onDragOver: (e) => { e.preventDefault(); if (!cm.drag) cset({ drag: true }); }, onDragLeave: () => cset({ drag: false }),
      onDrop: (e) => { e.preventDefault(); take(e); }, onFile: (e) => { take(e); if (e && e.target) e.target.value = ''; },
      removeImg: () => cset({ file: null, local: '', fileName: '', removed: true }),
      fileName: cm.fileName || 'Banner image', fileThumb: 'width: 80px; height: 45px; flex: none; border-radius: 8px; background: ' + (own ? 'url("' + own + '") center / cover' : 'var(--chip)') + ';',
      title: cm.title, onTitle: (e) => cset({ title: v(e) }),
      hook: cm.hook, hookCount: cm.hook.length + '/24', onHook: (e) => cset({ hook: v(e).slice(0, 24) }),
      types: D.types.map((t) => ({ label: t.label, pressed: cm.typeId === t.id ? 'true' : 'false', pick: () => cset({ typeId: cm.typeId === t.id ? '' : t.id }),
        sw: 'width: 10px; height: 28px; flex: none; background: ' + (TYPEFILL[t.label] || ['#6B6B6B'])[0] + ';',
        style: 'flex: 1 1 150px; display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 8px 14px; box-sizing: border-box; border-radius: 14px; text-align: left; letter-spacing: normal; color: var(--ink); cursor: pointer; font-size: 14px; font-weight: 600; ' + (cm.typeId === t.id ? 'background: var(--surface); border: 1.5px solid var(--ink);' : 'background: var(--surface-2); border: 1px solid var(--border);') })),
      platforms: CONTENT_PLATFORMS.map((p) => ({ label: p[1], pressed: cm.platform === p[0] ? 'true' : 'false', style: chip(cm.platform === p[0], 36), pick: () => cset({ platform: p[0] }) })),
      statuses: [['draft', 'Draft'], ['published', 'Published'], ['scheduled', 'Scheduled externally']].map((x) => ({ label: x[1], pressed: cm.status === x[0] ? 'true' : 'false', style: seg(cm.status === x[0]), pick: () => cset({ status: x[0] }) })),
      dateLabel: cm.status === 'draft' ? 'Planned date (optional)' : cm.status === 'scheduled' ? 'Goes live' : 'Published on', date: cm.date, onDate: (e) => cset({ date: v(e) }),
      url: cm.url, onUrl: (e) => cset({ url: v(e) }),
      views: cm.views, onViews: (e) => cset({ views: v(e) }), likes: cm.likes, onLikes: (e) => cset({ likes: v(e) }), comments: cm.comments, onComments: (e) => cset({ comments: v(e) }),
      notes: cm.notes, onNotes: (e) => cset({ notes: v(e) }),
      // Preview: the card as it shows on the Content page.
      thumbStyle: 'position: relative; aspect-ratio: 16 / 9; display: flex; flex-direction: column; justify-content: flex-end; padding: 44px 18px 18px; box-sizing: border-box; overflow: hidden; border-radius: 16px; color: ' + ink + '; background: ' + (pic ? '#222222 url("' + pic + '") center / cover no-repeat' : bg) + ';',
      showHook: showHook, hookStyle: hb.hookStyle, hiStyle: hb.hiStyle, hookHi: hk[0], hookRest: hk[1],
      typeLabel: ty ? ty.label : '', typeStyle: 'position: absolute; top: 12px; left: 12px; display: inline-flex; align-items: center; height: 22px; padding: 0 8px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; background: ' + tf[1] + '; color: ' + tf[0] + ';',
      state: cm.status === 'draft' ? 'Draft' : cm.status === 'scheduled' ? 'Scheduled externally' : 'Published',
      previewTitle: cm.title.trim() || 'Untitled content',
      previewLogo: cm.platform, previewMeta: [PLAT[cm.platform] || 'Other', chn ? chn.name : '', cm.date ? (cm.status === 'scheduled' ? 'Scheduled for ' : 'Published ') + ytDate(cm.date + 'T12:00:00') : ''].filter(Boolean).join('  ·  '),
      previewStats: [['Views', nums.views], ['Likes', nums.likes], ['Comments', nums.comments]].map((x) => ({ label: x[0], value: x[1] == null || Number.isNaN(x[1]) ? '–' : fmtCount(x[1]) })),
      doneLabel: done + ' of ' + checksList.length, doneN: String(done), doneMax: String(checksList.length),
      doneBar: 'width: ' + Math.round(done / checksList.length * 100) + '%; height: 100%; border-radius: 999px; background: var(--ink); transition: width 0.2s ease;',
      checks: checksList.map((x) => ({ label: x[0], on: !!x[1], sr: x[1] ? ', done' : ', missing', color: x[1] ? 'var(--ink)' : 'var(--muted)', box: box(!!x[1]) })),
      another: !!cm.another, onAnother: (e) => cset({ another: !!(e && e.target && e.target.checked) }), showAnother: !cm.id,
      save: save, saveLabel: cm.busy ? 'Saving…' : cm.id ? 'Save changes' : 'Add card', busy: !!cm.busy, close: close,
      err: cm.err, hasErr: !!cm.err,
      canDelete: !!cm.id, delLabel: cm.confirmDel ? 'Confirm delete' : 'Delete card',
      del: () => {
        if (!cm.confirmDel) return set({ cm: Object.assign({}, cm, { confirmDel: true }) });
        cset({ busy: true });
        A.deleteContentEntry(cm.id, cm.title.trim(), cm.keepPath || null).then(close).catch((err) => set((cur) => ({ cm: cur.cm ? Object.assign({}, cur.cm, { busy: false, err: err.message || String(err) }) : null })));
      },
      delStyle: 'min-height: 44px; padding: 0 16px; border: 1px solid ' + (cm.confirmDel ? 'transparent' : 'var(--border)') + '; border-radius: 14px; font-size: 14px; font-weight: 600; cursor: pointer; color: var(--red-ink); background: ' + (cm.confirmDel ? 'var(--red-soft)' : 'var(--surface)') + ';',
      onKey: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }
    };
  }
  ct.cm = cmv;
  ct.dds = cmDds;
  ct.hasViews = !isSponsor;
  ct.isVideos = cView === 'all';
  ct.isSocial = cView === 'social';
  ct.views = [['all', 'All content', allC.length], ['social', 'Social', BF.posts.length]].map((m) => ({ label: m[1], count: String(m[2]), badge: GRAYP, selected: cView === m[0] ? 'true' : 'false', pick: () => set({ cView: m[0] }), style: modeBtn(cView === m[0]) }));
  ct.social = {
    tabs: sTabs, hasTabs: BF.channels.length > 1, channels: bfChannels, hasChannels: bfChannels.length > 0, items: bfItems, hasItems: bfItems.length > 0,
    more: bfShown.length > bfCap ? 'Showing the latest ' + bfCap + ' of ' + bfShown.length + ' posts.' : '',
    loadMore: () => set({ bfCap: bfCap + 100 }),
    empty: !bfItems.length,
    emptyText: BF.posts.length ? 'No sent posts on this channel yet.' : !bfOn ? (role === 'admin' ? 'Connect Buffer in Workspace Settings to see sent social posts and how they performed.' : 'A Super Admin can connect Buffer to show social posts here.') : !bfSynced ? (role === 'admin' ? 'Nothing here yet. Use Sync now to pull your Buffer posts.' : 'Waiting for the first Buffer sync.') : 'No sent posts in Buffer yet.',
    canConnect: !bfOn && role === 'admin', goConnect: () => set({ nav: 'workspace', wsTab: 'integ' }),
    // Where a Super Admin looks for comments: Buffer's GraphQL API has no query for them (see providers/buffer.ts).
    gap: role === 'admin' ? 'Comments and DMs stay in Buffer. Its API shares posts and metrics, not conversations, so they cannot come into the Inbox yet.' : '',
    imgStyle: 'width: 72px; height: 72px; flex: none; object-fit: cover; display: block; border-radius: 10px; background: var(--chip-2);',
    mStyle: 'display: inline-flex; align-items: baseline; gap: 4px; font-size: 12px; color: var(--muted-2);'
  };
  if (ct.isSocial) {
    ct.syncNote = bfSynced ? 'Buffer synced ' + relTime(bfSynced, now) : bfOn ? 'Buffer not synced yet' : 'Buffer not connected';
    ct.syncLabel = !bfOn ? 'Connect Buffer' : s.integBusy === 'buffer:sync' ? 'Syncing…' : 'Sync now';
    ct.syncPick = () => {
      if (!bfOn) { set({ nav: 'workspace', wsTab: 'integ' }); return; }
      if (s.integBusy) return;
      set({ integBusy: 'buffer:sync' });
      A.syncIntegration(bfInteg).then(() => set({ integBusy: '' }));
    };
  }
  const socialStats = [
    ...audienceMetrics.map(([key, label]) => ({ label: label + ', 30 days', value: cnt(r30[key]), sub: 'Posts reporting ' + key })),
    { label: 'Engagements, 30 days', value: cnt(r30.eng), sub: 'Likes, comments, shares, reposts and saves' },
    { label: 'Engagement rate', value: bfPct(r30.rate), sub: 'Engagements per view' },
    { label: 'Posts sent, 30 days', value: String(r30.posts), sub: sCh === 'all' ? BF.channels.length + ' channels in Buffer' : bfName(bfCh[sCh]) }
  ];
  const videoStats = [
    { label: 'Views, all time', value: cnt(sumViews), sub: viewRows.length + ' published videos and posts in view' },
    { label: 'Engagement', value: engPct === null ? '–' : (engPct < 10 ? engPct.toFixed(1) : String(Math.round(engPct))) + '%', sub: 'Likes and comments per view' },
    { label: 'Scheduled', value: String(cShown.filter((x) => !x.live && !x.draft).length), sub: 'Waiting to publish' },
    { label: 'Need clipping', value: String(cShown.filter((x) => x.live && x.dist && x.dist.clipping !== 'Done').length), sub: 'Live without short clips' }
  ];
  const contentStats = ct.isSocial ? socialStats : videoStats;

  // ---------- Brand ----------
  const BRANDS = c.authBrands;
  const kitOf = {};
  D.brands.forEach((b) => { kitOf[b.name] = b; });
  const isChannel = (b) => !!kitOf[b] && kitOf[b].kind === 'channel';
  const bCh = BRANDS.indexOf(s.brCh) >= 0 ? s.brCh : (BRANDS[0] || '');
  const kb = kitOf[bCh] || { colors: [], fonts: [], tone: [], dos: [], donts: [], sections: [], assets: [] };
  const secs = kb.sections || [];
  const K = { colors: kb.colors || [], fonts: kb.fonts || [], tone: kb.tone || [], dos: kb.dos || [], donts: kb.donts || [] };
  const mark = (ok) => { const f = ok ? solid('green') : solid('red'); return 'width: 20px; height: 20px; flex: none; margin-top: 1px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 700; background: ' + f[0] + '; color: ' + f[1] + ';'; };
  const brandRows = (b) => scoped.filter((r) => r.channel === b || r.sponsor === b);
  const ini = (b) => b.replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const pickerItem = (b) => {
    const on = b === bCh;
    const n = brandRows(b).length;
    return { name: b, initials: ini(b), sub: n + (n === 1 ? ' project' : ' projects'), current: on ? 'page' : 'false', pick: () => set({ brCh: b }), tile: c.brandTile(32),
      style: 'display: flex; align-items: center; gap: 10px; width: 100%; min-height: 52px; padding: 6px 10px; box-sizing: border-box; border: 0; border-radius: 12px; text-align: left; cursor: pointer; letter-spacing: normal; line-height: 1.3; background: ' + (on ? 'var(--chip-2)' : 'transparent') + ';' };
  };
  const readOnly = role !== 'admin' && !(role === 'manager' && me.perms.has('brands:edit'));
  const kit = kitOf[bCh] || null;
  const onText = (h) => (/^#[0-9a-f]{6}$/i.test(h || '') && lumOf(h) < 0.45 ? '#FFFFFF' : '#111111');
  const accentTile = (b, size) => { const k = kitOf[b]; return c.brandTile(size) + (k && k.color ? ' background: ' + k.color + '; color: ' + onText(k.color) + ';' : ''); };
  const fileSize = (n) => !n ? '' : n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB';
  const fileMeta = (a) => [String(a.name || '').split('.').pop().toUpperCase(), fileSize(a.size), a.at ? relTime(a.at, now) : ''].filter(Boolean).join('  ·  ');
  const kAssets = (kb.assets || []).filter(Boolean);
  const logoFiles = kAssets.filter((a) => !Array.isArray(a) && a.kind === 'logo');
  const otherFiles = kAssets.filter((a) => Array.isArray(a) || a.kind !== 'logo');
  const urls = kb.logoUrls || {};
  // Social links: [platform, url] pairs. A blank platform is read from the URL's host.
  const normUrl = (u) => { const x = String(u || '').trim(); if (!x) return ''; const full = /^https?:\/\//i.test(x) ? x : 'https://' + x.replace(/^\/+/, ''); try { const o = new URL(full); return o.hostname.includes('.') ? o.href : ''; } catch { return ''; } };
  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const guessSocial = (u) => socialHosts[hostOf(normUrl(u))] || 'website';
  const socialName = (id) => (socialOf(id) || { name: 'Link' }).name;
  const socialHandle = (u) => { const h = hostOf(u); const path = (() => { try { return new URL(u).pathname.replace(/\/+$/, ''); } catch { return ''; } })(); return socialHosts[h] && path ? (path.split('/').filter(Boolean).pop().replace(/^@?/, '@')) : h + path; };
  const kSocials = (kb.socials || []).filter((x) => Array.isArray(x) && x[1]);

  // app: Super Admins create brands. A channel brand also gets a channel so projects can link to it.
  const nb = {
    open: !!s.brNew,
    name: s.brNewName || '', kind: s.brNewKind || 'channel',
    onName: (e) => set({ brNewName: e && e.target ? e.target.value : '', brErr: '' }),
    kinds: [['channel', 'Channel', 'A show or channel you produce'], ['sponsor', 'Sponsor', 'A brand that sponsors your projects']].map((k) => {
      const on = (s.brNewKind || 'channel') === k[0];
      return { label: k[1], desc: k[2], on: on ? 'true' : 'false', pick: () => set({ brNewKind: k[0] }),
        style: 'flex: 1 1 180px; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 12px 14px; border-radius: 12px; text-align: left; cursor: pointer; background: ' + (on ? 'var(--chip-2)' : 'transparent') + '; border: 1px solid ' + (on ? 'var(--ink)' : 'var(--border)') + ';' };
    }),
    // Sponsor brands: which sponsor account it belongs to. Accounts that already have a brand are left out.
    isSponsor: (s.brNewKind || 'channel') === 'sponsor',
    account: s.brNewAcct === undefined ? 'new' : s.brNewAcct,
    onAccount: (e) => set({ brNewAcct: val(e) }),
    accounts: [{ value: 'new', label: 'New sponsor account' }]
      .concat(D.accounts.filter((a) => a.type === 'sponsor' && !D.brands.some((b) => b.account_id === a.id)).map((a) => ({ value: a.id, label: a.name })))
      .concat([{ value: '', label: 'No account (only Super Admins can see it)' }]),
    accountHelp: (s.brNewAcct === undefined || s.brNewAcct === 'new') ? 'Creates a sponsor account with this name, with the portal off. Invite a contact from Clients & Sponsors.'
      : s.brNewAcct ? 'The sponsor and the team on its projects can see this brand.' : 'Link an account later to share it with the sponsor and the team.',
    err: s.brErr || '', hasErr: !!s.brErr, busy: !!s.brBusy,
    close: () => set({ brNew: false, brErr: '' }),
    create: () => {
      const name = (s.brNewName || '').trim();
      if (!name) return set({ brErr: 'Give the brand a name.' });
      if (s.brBusy) return;
      set({ brBusy: true });
      A.createBrand({ name: name, kind: s.brNewKind || 'channel', account: s.brNewAcct === undefined ? 'new' : s.brNewAcct })
        .then(() => set({ brNew: false, brBusy: false, brNewName: '', brErr: '', brCh: name }))
        .catch((err) => set({ brBusy: false, brErr: err.message }));
    }
  };
  const openNewBrand = () => set({ brNew: true, brNewName: '', brNewKind: 'channel', brNewAcct: undefined, brErr: '', brBusy: false });

  // app: one dialog edits everything stored on the brand kit.
  const ed = s.brEdit || null;
  const ue = (patch) => set({ brEdit: Object.assign({}, s.brEdit, patch), brLeave: false, brErr: '', brErrPane: '' });
  // Change handlers take an input event or, from a Dropdown, the value itself.
  const val = (e) => (typeof e === 'string' ? e : e && e.target ? e.target.value : '');
  const brFail = (pane, msg) => set({ brErr: msg, brErrPane: pane });
  const rowsOf = (key, cols) => ((ed && ed[key]) || []).map((row, i) => {
    const o = { remove: () => ue({ [key]: ed[key].filter((x, j) => j !== i) }), aria: 'Remove row ' + (i + 1) };
    cols.forEach((col, ci) => {
      o[col] = row[ci] || '';
      o['on' + col.charAt(0).toUpperCase() + col.slice(1)] = (e) => { const v = val(e); ue({ [key]: ed[key].map((x, j) => (j === i ? x.map((y, k) => (k === ci ? v : y)) : x)) }); };
    });
    return o;
  });
  const normHex = (h) => { let x = String(h || '').trim().replace(/^#/, ''); if (/^[0-9a-f]{3}$/i.test(x)) x = x.split('').map((ch) => ch + ch).join(''); return /^[0-9a-f]{6}$/i.test(x) ? '#' + x.toUpperCase() : ''; };
  const lines = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const edit = !ed ? null : {
    name: ed.name, onName: (e) => ue({ name: val(e) }),
    // Sponsor brands made with "No account / link later" are linked to their sponsor account here (Super Admin).
    canAccount: role === 'admin' && !!kit && kit.kind === 'sponsor', account: ed.account || '', onAccount: (e) => ue({ account: val(e) }),
    accounts: [{ value: '', label: 'No account (Super Admins only)' }].concat(D.accounts.filter((a) => a.type === 'sponsor').map((a) => ({ value: a.id, label: a.name }))),
    initials: ini(ed.name || '-'), subtitle: (String(ed.name || '').trim() || 'Untitled') + '  ·  ' + (isChannel(bCh) ? 'Channel' : 'Sponsor'),
    tile: c.brandTile(48) + (normHex(ed.color) ? ' background: ' + normHex(ed.color) + '; color: ' + onText(normHex(ed.color)) + ';' : ''),
    color: ed.color, colorPick: normHex(ed.color) || '#5F5F5F', onColor: (e) => ue({ color: val(e) }), colorBad: !!String(ed.color || '').trim() && !normHex(ed.color),
    moveRow: (key, from, to) => { const rows = (ed[key] || []).slice(); rows.splice(to, 0, rows.splice(from, 1)[0]); ue({ [key]: rows }); },
    colors: rowsOf('colors', ['name', 'hex']).map((r) => Object.assign(r, { pick: normHex(r.hex) || '#FFFFFF', valid: !!normHex(r.hex), bad: !normHex(r.hex) && String(r.hex).replace('#', '').trim().length > 0 })),
    addColor: () => ue({ colors: (ed.colors || []).concat([['', '#']]) }),
    fonts: rowsOf('fonts', ['name', 'use', 'weight']),
    addFont: () => ue({ fonts: (ed.fonts || []).concat([['', '', '400']]) }),
    tone: ed.tone, onTone: (e) => ue({ tone: val(e) }),
    voice: ed.voice, onVoice: (e) => ue({ voice: val(e) }), voiceCount: String(ed.voice || '').length + ' / 6000',
    dos: ed.dos, onDos: (e) => ue({ dos: val(e) }),
    donts: ed.donts, onDonts: (e) => ue({ donts: val(e) }),
    socials: rowsOf('socials', ['platform', 'url']).map((r, i) => {
      const url = normUrl(r.url);
      const known = url ? socialHosts[hostOf(url)] || '' : '';
      const detected = url ? known || 'website' : '';
      const mismatch = r.platform && known && known !== r.platform ? { name: socialName(known), use: () => ue({ socials: ed.socials.map((x, j) => (j === i ? [known, x[1]] : x)) }) } : null;
      return Object.assign(r, { detected, detectedName: detected ? socialName(detected) : '', href: url, bad: !!String(r.url).trim() && !url, mismatch, example: (socialOf(r.platform || detected) || { example: 'instagram.com/yourbrand' }).example });
    }),
    socialCount: (ed.socials || []).filter((r) => String(r[1] || '').trim()).length,
    socialOpts: [{ value: '', label: 'Detect from link' }].concat(SOCIALS.map((x) => ({ value: x.id, label: x.name }))),
    platforms: SOCIALS.map((x) => ({
      id: x.id, name: x.name,
      used: (ed.socials || []).some((r) => r[0] === x.id || (!r[0] && String(r[1] || '').trim() && guessSocial(r[1]) === x.id)),
      add: () => ue({ socials: (ed.socials || []).concat([[x.id, '']]) })
    })),
    addSocial: () => ue({ socials: (ed.socials || []).concat([['', '']]) }),
    sections: rowsOf('sections', ['title', 'text']),
    addSection: (title) => ue({ sections: (ed.sections || []).concat([[title || '', '']]) }),
    voiceLabel: isChannel(bCh) ? 'Voice' : 'Talking points',
    err: s.brErr || '', hasErr: !!s.brErr, errPane: s.brErrPane || '',
    dirty: JSON.stringify(ed) !== s.brEditBase,
    leaving: !!s.brLeave,
    keepEditing: () => set({ brLeave: false }),
    discard: () => set({ brEdit: null, brEditBase: '', brLeave: false, brDel: false, brErr: '', brErrPane: '' }),
    confirm: !!s.brDel,
    keepBrand: () => set({ brDel: false }),
    delNote: s.brDel ? 'This deletes ' + bCh + ', its files and every idea filed under it. It cannot be undone.' : '',
    del: () => {
      if (!s.brDel) return set({ brDel: true });
      set({ brEdit: null, brEditBase: '', brLeave: false, brDel: false, brCh: '' });
      A.deleteBrand(kit);
    },
    // Closing with edits asks first, so a stray click or Esc cannot lose them.
    close: () => (JSON.stringify(ed) !== s.brEditBase ? set({ brLeave: true, brDel: false }) : set({ brEdit: null, brEditBase: '', brLeave: false, brDel: false, brErr: '', brErrPane: '' })),
    save: async () => {
      if (s.brBusy) return;
      const name = (ed.name || '').trim();
      if (!name) return brFail('identity', 'The brand needs a name.');
      if (D.brands.some((b) => b.id !== kit.id && b.name.toLowerCase() === name.toLowerCase())) return brFail('identity', 'Another brand already uses that name.');
      const accent = String(ed.color || '').trim() ? normHex(ed.color) : '';
      if (String(ed.color || '').trim() && !accent) return brFail('identity', 'Accent color must be a hex code like #1A73E8.');
      const colors = (ed.colors || []).filter((r) => (r[0] || '').trim() || String(r[1] || '').replace('#', '').trim());
      const bad = colors.find((r) => !normHex(r[1]));
      if (bad) return brFail('colors', 'Fix the hex code for ' + ((bad[0] || '').trim() || 'the unnamed color') + '.');
      const socials = (ed.socials || []).filter((r) => String(r[1] || '').trim());
      const badLink = socials.find((r) => !normUrl(r[1]));
      if (badLink) return brFail('social', 'Fix the link ' + String(badLink[1]).trim() + '. Use a full address like instagram.com/yourbrand.');
      const patch = {
        name: name, color: accent || null,
        colors: colors.map((r) => [(r[0] || '').trim() || normHex(r[1]), normHex(r[1])]),
        fonts: (ed.fonts || []).filter((r) => (r[0] || '').trim()).map((r) => [r[0].trim(), (r[1] || '').trim(), "'" + r[0].trim().replace(/'/g, '') + "', system-ui, sans-serif", String(r[2] || '400').trim() || '400']),
        tone: String(ed.tone || '').split(',').map((x) => x.trim()).filter(Boolean),
        dos: lines(ed.dos), donts: lines(ed.donts),
        sections: (ed.sections || []).filter((r) => (r[0] || '').trim() && lines(r[1]).length).map((r) => [r[0].trim(), lines(r[1])])
      };
      const nextSocials = socials.map((r) => [r[0] || guessSocial(r[1]), normUrl(r[1])]);
      // Sent only when changed, so saving still works before the socials column exists.
      if (JSON.stringify(nextSocials) !== JSON.stringify(kSocials)) patch.socials = nextSocials;
      // Sent only when changed, so saving still works before the voice_prompt column exists.
      const voice = String(ed.voice || '').trim().slice(0, 6000);
      if (voice !== String(kb.voice_prompt || '')) patch.voice_prompt = voice;
      if (role === 'admin' && kit.kind === 'sponsor' && (ed.account || null) !== (kit.account_id || null)) patch.account_id = ed.account || null;
      set({ brBusy: true, brErr: '' });
      try { await A.updateBrand(kit, patch); set({ brEdit: null, brEditBase: '', brLeave: false, brErr: '', brErrPane: '', brDel: false, brCh: name }); }
      catch (e) { set({ brErr: 'Could not save. Your edits are preserved. ' + e.message }); }
      finally { set({ brBusy: false }); }
    }
  };
  const openEdit = () => {
    const draft = {
      name: bCh, color: kb.color || '', account: kb.account_id || '',
      colors: K.colors.map((x) => [x[0], x[1]]),
      fonts: K.fonts.map((x) => [x[0], x[1], String(x[3] || '400')]),
      tone: K.tone.join(', '), dos: K.dos.join('\n'), donts: K.donts.join('\n'), voice: kb.voice_prompt || '',
      sections: secs.map((x) => [x[0], (x[1] || []).join('\n')]),
      socials: kSocials.map((x) => [x[0], x[1]])
    };
    set({ brErr: '', brErrPane: '', brDel: false, brLeave: false, brEdit: draft, brEditBase: JSON.stringify(draft) });
  };

  const br = {
    hasPicker: BRANDS.length > 1,
    groups: [['Channels', BRANDS.filter(isChannel)], ['Sponsors', BRANDS.filter((b) => !isChannel(b))]].filter((g) => g[1].length).map((g) => ({ title: g[0], items: g[1].map((b) => Object.assign(pickerItem(b), { tile: accentTile(b, 32) })) })),
    isEmpty: BRANDS.length === 0,
    emptyTitle: role === 'admin' ? 'Add your first brand' : 'No brands yet',
    emptyText: role === 'admin'
      ? 'Brands hold the logos, colors, type and voice the team works from. Every idea belongs to a brand, so add one to start filing ideas.'
      : isSponsor ? 'Your brand kit has not been set up yet. The production team adds it.' : 'Brands show up here once you are assigned to a project for one.',
    canAdd: role === 'admin' || (role === 'manager' && me.perms.has('brands:create')), add: openNewBrand,
    name: bCh || 'No brands yet', initials: ini(bCh || '-'), tileLg: accentTile(bCh, 48),
    kind: isChannel(bCh) ? 'Channel' : 'Sponsor', kindStyle: hardBlock(solid(isChannel(bCh) ? 'blue' : 'amber'), 26),
    sub: (isChannel(bCh) ? 'Channel brand' : 'Sponsor brand') + '  ·  ' + brandRows(bCh).length + ' linked projects in your view',
    readOnly: readOnly, canEdit: !readOnly && !!kit, openEdit: openEdit,
    uploadLogo: () => kit && A.uploadBrandFile(kit, 'logo'),
    uploadFile: () => kit && A.uploadBrandFile(kit, 'file'),
    logos: logoFiles.map((a) => ({
      name: a.name, url: urls[a.path] || '', hasUrl: !!urls[a.path], aria: 'Download ' + a.name, removeAria: 'Remove ' + a.name,
      open: () => A.openBrandFile(a), remove: () => A.removeBrandFile(kit, a), canRemove: !readOnly
    })),
    logoNote: logoFiles.length ? '' : readOnly ? 'No logo files yet. A Super Admin adds them.' : 'No logo files yet. Upload PNG, SVG or JPG files.',
    fontsNote: K.fonts.length ? '' : 'No fonts saved for this brand.',
    colorsNote: K.colors.length ? '' : 'No colors saved for this brand.',
    fonts: K.fonts.map((f) => ({ name: f[0], use: f[1], sampleStyle: 'width: 72px; flex: none; font-family: ' + f[2] + '; font-weight: ' + f[3] + '; font-size: 40px; line-height: 1; letter-spacing: -0.02em; color: var(--ink);' })),
    colors: K.colors.map((cl) => ({
      name: cl[0], hex: cl[1], aria: 'Copy ' + cl[0] + ' ' + cl[1], btn: s.copied === cl[1] ? 'Copied' : 'Copy',
      swatch: 'display: block; height: 72px; background: ' + cl[1] + ';' + (lumOf(cl[1]) > 0.85 ? ' border-bottom: 1px solid var(--line);' : ''),
      // Says Copied only once the clipboard took it (A.copyText falls back to a prompt to copy by hand).
      copy: () => A.copyText(cl[1], 'Copied ' + cl[1] + '.').then((ok) => { if (ok) set({ copied: cl[1] }); })
    })),
    tagStyle: 'display: inline-flex; align-items: center; height: 26px; padding: 0 10px; border-radius: 999px; background: var(--chip-2); color: var(--ink-2); font-size: 12px; font-weight: 600;',
    rules: [
      { title: isChannel(bCh) ? 'Voice' : 'Talking points', hasTags: K.tone.length > 0, tags: K.tone, items: K.dos.map((t) => ({ text: t, mark: '+', markStyle: mark(true) })).concat(K.donts.map((t) => ({ text: t, mark: '−', markStyle: mark(false) }))) }
    ].concat(secs.map((sc) => ({ title: sc[0], hasTags: false, tags: [], items: (sc[1] || []).map((t) => ({ text: t, mark: '+', markStyle: mark(true) })) })))
      .filter((rl) => rl.tags.length || rl.items.length),
    voicePrompt: String(kb.voice_prompt || '').trim(), hasVoicePrompt: !!String(kb.voice_prompt || '').trim(),
    rulesNote: !kit || K.tone.length || K.dos.length || K.donts.length || secs.length || String(kb.voice_prompt || '').trim() ? '' : readOnly ? 'No voice or rules saved for this brand.' : 'No voice or rules yet. Use Edit brand to write the voice prompt or add tone, do\'s and don\'ts.',
    socials: kSocials.map((x) => ({
      id: x[0], name: socialName(x[0]), handle: socialHandle(x[1]), url: x[1],
      openAria: 'Open ' + socialName(x[0]) + ' for ' + bCh + ' in a new tab', copyAria: 'Copy ' + socialName(x[0]) + ' link',
      btn: s.copied === x[1] ? 'Copied' : 'Copy',
      copy: () => A.copyText(x[1], 'Copied ' + socialName(x[0]) + ' link.').then((ok) => { if (ok) set({ copied: x[1] }); })
    })),
    hasSocials: kSocials.length > 0,
    socialsNote: readOnly ? 'No social links saved for this brand.' : 'Add the brand\'s channels and profiles so the team can link and tag them.',
    refsNote: brandRows(bCh).length ? '' : 'No projects linked to this brand yet.',
    assetsNote: otherFiles.length ? '' : readOnly ? 'No files saved for this brand.' : 'No files yet. Upload guidelines, packs or templates.',
    refs: brandRows(bCh).slice(0, 4).map((r) => ({ name: r.title, meta: r.status + '  ·  Pub ' + r.pub, isProject: true, isLink: false, open: openProj(r.job), aria: 'Open ' + r.title })),
    assets: otherFiles.map((a) => Array.isArray(a)
      ? { name: a[0], meta: a[1], aria: 'Download ' + a[0], canOpen: false, open: () => {}, canRemove: false, remove: () => {}, removeAria: '' }
      : { name: a.name, meta: fileMeta(a), aria: 'Download ' + a.name, canOpen: true, open: () => A.openBrandFile(a), canRemove: !readOnly, remove: () => A.removeBrandFile(kit, a), removeAria: 'Remove ' + a.name }),
    nb: nb, edit: edit, hasEdit: !!edit
  };

  // ---------- Settings ----------
  const prof = Object.assign({ name: me.fullName, email: me.email }, s.prof || {});
  const setProf = (patch) => { set({ prof: Object.assign({}, prof, patch) }); if (patch.name !== undefined) A.saveProfileName(patch.name); };
  const R = ROLES.find((x) => x.id === role) || ROLES[0];
  const prefs = me.prefs || {};
  const myN = Object.assign({ email: true, digest: false, slack: false, banner: true, push: false, quiet: false }, prefs.myN || {}, s.myN || {});
  const mfaOn = s.mfa === undefined ? !!prefs.mfa : !!s.mfa;
  const slackOn = role !== 'admin' || (D.integrations || []).some((g) => g.provider === 'slack' && g.status === 'connected');
  const allowed = c.allowedViews;
  const VIEWS = [['table', 'Table'], ['kanban', 'Kanban'], ['list', 'List'], ['timeline', 'Timeline'], ['calendar', 'Calendar']].filter((v) => allowed.indexOf(v[0]) >= 0);
  const pf = {
    name: prof.name, email: prof.email,
    initials: String(prof.name || '?').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
    avatarStyle: 'width: 56px; height: 56px; border-radius: 999px; flex: none; display: inline-flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 700; color: #FFFFFF; background: ' + actColor(first(prof.name)) + ';',
    roleLabel: me.dbRole === 'client' ? 'Client' : R.label, roleStyle: hardBlock(role === 'admin' ? ['var(--inv)', 'var(--inv-ink)'] : solid({ manager: 'green', editor: 'blue', sponsor: 'amber', designer: 'violet' }[role]), 24) + ' align-self: flex-start;',
    roleNote: role === 'admin' ? (me.isOwner ? 'You own this workspace. Manage everyone else from Admin.' : 'You have full access. Manage everyone else from Admin.') : 'Your user type and board views are set by a Super Admin.',
    onName: (e) => setProf({ name: (e && e.target ? e.target.value : '') }),
    onEmail: (e) => set({ prof: Object.assign({}, prof, { email: e && e.target ? e.target.value : '' }) }),
    onEmailBlur: () => { if (prof.email && prof.email !== me.email) A.changeEmail(prof.email); },
    segs: [
      { label: 'Theme', options: [['light', 'Light'], ['dark', 'Dark']].map((o) => ({ label: o[1], on: c.theme === o[0] ? 'true' : 'false', pick: () => { set({ theme: o[0] }); A.savePrefs({ theme: o[0] }); }, style: seg2(c.theme === o[0]) })) },
      { label: 'Row density', options: [['Comfortable', 'Comfortable'], ['Compact', 'Compact']].map((o) => ({ label: o[1], on: c.density === o[0] ? 'true' : 'false', pick: () => { set({ density: o[0] }); A.savePrefs({ density: o[0] }); }, style: seg2(c.density === o[0]) })) }
    ],
    views: VIEWS.map((v) => ({ value: v[0], label: v[1], on: s.view === v[0] })),
    onView: (e) => { const v = e && e.target ? e.target.value : 'table'; set({ view: v }); A.savePrefs({ view: v }); },
    notifs: [['email', 'Email alerts', 'Assignments, revisions, approvals and deadlines'], ['digest', 'Daily email digest', 'Your deadlines, publish dates and unread updates at 8 AM'],
      ['slack', 'Slack alerts', slackOn ? 'Assignments, revisions, status changes and deadlines in Slack' : 'Needs Slack connected in Workspace Settings'], ['banner', 'Pop-up banners', 'A banner in the corner for each new notification while the app is open'], ['push', 'Desktop push', 'System notifications while the app is open'], ['quiet', 'Quiet hours', 'Hold email and Slack alerts from 7 PM to 8 AM']].filter(n => n[0] !== 'digest' || !isSponsor).map((n) => Object.assign({ label: n[1], desc: n[2], toggle: () => {
      const next = Object.assign({}, myN, { [n[0]]: !myN[n[0]] });
      const save = () => { set({ myN: next }); A.savePrefs({ myN: next }); };
      // Desktop push needs the browser's permission first; saving it on without that would promise nothing.
      if (n[0] === 'push' && next.push) {
        if (typeof Notification === 'undefined') return A.toast('This browser does not support desktop notifications.');
        if (Notification.permission === 'granted') return save();
        if (Notification.permission === 'denied') return A.toast('Notifications are blocked for this site. Allow them in your browser\'s site settings, then turn this on.');
        return Notification.requestPermission().then((p) => (p === 'granted' ? save() : A.toast('Desktop push stays off because the browser did not allow notifications.')));
      }
      save();
    } }, sw(myN[n[0]]))),
    // Two-step sign in turns on only after an authenticator code verifies (A.enrollMfa / verifyMfa), and off by removing the factors.
    mfa: Object.assign({ toggle: () => {
      if (mfaOn) {
        if (!s.mfaOff) { set({ mfaOff: true }); return A.toast('Press the switch again to turn off two-step sign in.'); }
        set({ mfaOff: false });
        return A.disableMfa().then(() => set({ mfa: false })).catch((err) => A.toast(err.message));
      }
      A.enrollMfa().then((d) => set({ rec: { kind: 'mfa', id: d.factorId, draft: { code: '', qr: d.qr, secret: d.secret }, err: '', busy: false } }))
        .catch((err) => A.toast('Two-step sign in could not start: ' + err.message));
    } }, sw(mfaOn)),
    pwSub: me.pwChangedAt ? 'Last changed ' + relTime(me.pwChangedAt, now) : 'Send yourself a reset link',
    changePassword: () => A.resetPassword(),
    signOut: () => A.signOut('local'),
    signOutAll: () => A.signOut('global')
  };

  // ---------- Performance (lib/studio/vals-perf.js) ----------
  const perf = page === 'perf' ? perfVals({ s: s, set: set, D: D, A: A, now: now, hardBlock: hardBlock, solid: solid }) : null;

  // ---------- Page header ----------
  const tagS = 'display: inline-flex; align-items: center; height: 26px; padding: 0 10px; border-radius: 999px; background: var(--chip-2); color: var(--ink-3); font-size: 12px; font-weight: 600;';
  const P = {
    alerts: naTab === 'msgs'
      ? { eyebrow: 'Messages', title: 'Inbox', desc: 'Messages and mentions from connected tools.', note: mUnread ? mUnread + ' unread' : 'All read', ghost: mUnread ? 'Mark visible read' : '', ghostPick: () => markMsgs(mList.filter((m) => m.isUnread).map((m) => m.id)) }
      : { eyebrow: isSponsor ? acctName : 'Notifications and activity', title: 'Inbox', desc: isSponsor ? 'Project updates, approval requests and idea discussions for ' + acctName + '.' : role === 'admin' ? 'Your notifications plus activity across the workspace.' : 'Your assignments, deadlines, revisions and comments.', note: unread ? unread + ' unread' : 'All read', ghost: unread && naTab === 'notif' ? 'Mark visible read' : '', ghostPick: () => { const ids = nList.filter((n) => n.isUnread).map((n) => n.id); const m = Object.assign({}, nRead); ids.forEach((id) => { m[id] = true; }); set({ nRead: m }); A.markRead(ids); } },
    content: { eyebrow: 'Library', title: 'Content', desc: 'Everything published and scheduled, with performance and distribution status.', stats: contentStats, note: ct.syncNote, ghost: role === 'admin' ? ct.syncLabel : '', ghostLogo: ct.syncLabel === 'Connect YouTube' ? 'youtube' : '', ghostPick: ct.syncPick },
    perf: perf ? { eyebrow: 'Analytics', title: 'Performance', desc: 'How published videos and posts perform across your connected integrations.', note: perf.syncNote, ghost: perf.syncLabel, ghostPick: perf.syncPick } : null,
    brand: { eyebrow: isSponsor ? 'Your brand' : ['admin','manager'].includes(role) ? 'All brands' : 'Brands on your assignments', title: isSponsor ? 'My Brand' : 'Brand', desc: isSponsor ? 'Your assets, references and guidelines as the production team sees them.' : 'Logos, colors, type, voice and sponsor rules for each brand.', primary: br.canAdd ? 'New brand' : '', primaryPick: openNewBrand, ghost: br.canEdit ? 'Edit brand' : '', ghostPick: openEdit },
    ideas: { eyebrow: ['admin','manager'].includes(role) ? 'All brands' : isSponsor ? acctName : 'Your assigned brands', title: 'Ideas & Research', desc: ['admin','manager'].includes(role) ? 'Capture manual and AI ideas, sharpen the pitch, approve the keepers.' : isSponsor ? 'Add, edit, discuss and archive ideas for ' + acctName + '.' : 'Create ideas and research for the brands you design for. Comment on any of them.', primary: c.ideas.canCreate ? 'Capture idea' : '', primaryKbd: c.ideas.canCreate ? 'C' : '', primaryPick: c.ideas.openNew, ghost: c.ideas.canResearch ? 'Run research' : '', ghostPick: c.ideas.openResearch },
    settings: { eyebrow: 'Account', title: 'Settings', desc: 'Your profile, appearance, notifications and security.', note: 'Changes save automatically' }
  };
  const P0 = P[page] || P.alerts;
  const pg = {
    eyebrow: P0.eyebrow, title: P0.title, desc: P0.desc,
    hasTag: !!P0.tag, tag: P0.tag || '', tagStyle: tagS,
    hasNote: !!P0.note, note: P0.note || '',
    hasGhost: !!P0.ghost, ghost: P0.ghost || '', ghostLogo: P0.ghostLogo || '', ghostPick: P0.ghostPick || (() => {}),
    hasPrimary: !!P0.primary, primary: P0.primary || '', primaryPick: P0.primaryPick || (() => {}), primaryKbd: P0.primaryKbd || '',
    hasStats: !!P0.stats, stats: P0.stats || [],
    isAlerts: page === 'alerts', isContent: page === 'content', isPerf: page === 'perf', isBrand: page === 'brand', isSettings: page === 'settings', isIdeas: page === 'ideas'
  };
  return { chat: chat, nt: nt, ct: ct, perf: perf, br: br, pf: pf, pg: pg, unread: unread };
}

export { startOfDay };
