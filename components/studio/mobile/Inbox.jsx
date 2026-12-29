'use client';
// Phone Inbox screen (handoff § Screen by screen > Inbox, screenshots/Inbox*.png).
// Alerts, Activity and Messages are the desktop Inbox's own lists (V.inbox, lib/studio/vals-pages.js).
import { css } from '@/lib/studio/css';
import { MobileShell, Select, Segmented, Pill, EmptyState, LoadMore, Icon, ICON } from './ui';

const TAB_LABEL = { Notifications: 'Alerts' };
const TONE = { Mention: 'violet', Status: 'blue', Approval: 'green', Deadline: 'red', Assignment: 'amber', Idea: 'coral', Comment: 'blue', Project: 'blue', Slack: 'violet', Buffer: 'blue' };
const PAGE = 30;
const CHECKS = 'M2 12.5l4 4 8-9M12 16.5l1.5 1.5L22 8';

const Face = ({ it }) => <span className="m-avatar" aria-hidden="true" style={{ ...css(it.avatarStyle), width: 36, height: 36, fontSize: 13 }}>{it.initials}</span>;

function Sentence({ it }) {
  return <span className="m-inrow-text"><b>{it.who}</b> {it.text}{it.target ? <> <b>{it.target}</b></> : null}</span>;
}

function Row({ it, kind }) {
  const body = (
    <>
      {kind === 'activity' ? null : <span className="m-dot m-inrow-dot" style={{ background: it.unread ? 'var(--m-unread)' : 'transparent' }}></span>}
      <Face it={it} />
      <span className="m-inrow-main">
        {kind === 'msg'
          ? <><span className="m-inrow-text"><b>{it.who}</b>{it.chan ? <span className="m-inrow-chan"> in {it.chan}</span> : null}</span><span className="m-inrow-quote">{it.text}</span></>
          : <Sentence it={it} />}
        {it.hasQuote ? <span className="m-inrow-quote">{it.quote}</span> : null}
        <span className="m-inrow-meta">
          {kind === 'msg'
            ? <><Pill tone={TONE[it.srcLabel]}>{it.srcLabel}</Pill>{it.hasKind ? <Pill>{it.kindLabel}</Pill> : null}</>
            : <Pill tone={TONE[kind === 'activity' ? it.cat : it.typeLabel]}>{kind === 'activity' ? it.cat : it.typeLabel}</Pill>}
          <span>{it.time}</span>
          {it.unread ? <span className="m-vh">Unread</span> : null}
        </span>
      </span>
    </>
  );
  if (kind === 'msg') {
    return (
      <li className="m-inrow" data-read={it.unread ? undefined : ''}>
        {it.hasUrl
          ? <a className="m-inrow-btn" href={it.url} target="_blank" rel="noreferrer" aria-label={it.openLabel + ': ' + it.who} onClick={it.open}>{body}</a>
          : <button type="button" className="m-inrow-btn" onClick={it.markRead}>{body}</button>}
      </li>
    );
  }
  return (
    <li className="m-inrow" data-read={kind === 'activity' || it.unread ? undefined : ''}>
      <button type="button" className="m-inrow-btn" onClick={it.open}>{body}</button>
    </li>
  );
}

function Groups({ groups, kind, limit }) {
  let left = limit;
  const today = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return groups.map((g) => {
    const items = g.items.slice(0, Math.max(0, left));
    left -= items.length;
    if (!items.length) return null;
    return (
      <section key={g.title} className="m-section" aria-label={g.title}>
        <div className="m-dayhd"><h2>{g.title}</h2>{g.title === 'Today' ? <span>{today}</span> : null}</div>
        <ul className="m-listcard m-plain">{items.map((it, i) => <Row key={i} it={it} kind={kind} />)}</ul>
      </section>
    );
  });
}

export default function Inbox({ V }) {
  const { s, set } = V.m;
  const ib = V.inbox;
  const kind = ib.isMsgs ? 'msg' : ib.isActivity ? 'activity' : 'notif';
  const tabs = ib.modes.map((m, i) => ({ id: String(i), label: TAB_LABEL[m.label] || m.label, count: m.label === 'Messages' && m.count === '0' ? '' : m.count === '0' ? '' : m.count }));
  const tabOn = String(Math.max(0, ib.modes.findIndex((m) => m.selected === 'true')));
  const filters = kind === 'msg' ? ib.msg.tabs : ib.tabs;
  const filterOn = String(Math.max(0, filters.findIndex((t) => t.pressed === 'true')));
  const groups = kind === 'msg' ? ib.msg.groups : kind === 'activity' ? ib.actGroups : ib.groups;
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const limit = s.mInboxN || PAGE;
  const unread = kind === 'msg' ? ib.msg.unread : ib.unread;
  const markAll = kind === 'msg' ? ib.msg.markAll : ib.markAll;
  const filtered = filterOn !== '0';
  return (
    <MobileShell V={V} title="Inbox" gap="20" sub={ib.unread ? ib.unread + ' unread' : 'All caught up'}
      actions={<button type="button" className="m-btn m-btn-line" disabled={!unread} onClick={markAll}><Icon d={CHECKS} />Mark read</button>}
      toolbar={<>
        <Segmented label="Inbox sections" options={tabs} value={tabOn} onChange={(id) => { ib.modes[Number(id)].pick(); set({ mInboxN: PAGE }); }} />
        {kind !== 'activity' && (kind === 'notif' || filters.length > 2) ? (
          <Select label="Filter" value={filterOn} onChange={(v) => { filters[Number(v)].pick(); set({ mInboxN: PAGE }); }}
            options={filters.map((t, i) => ({ value: String(i), label: t.label + ' · ' + t.count }))} />
        ) : null}
      </>}>
      {kind === 'activity' && total ? <p className="m-note">{ib.actNote}</p> : null}
      {kind === 'msg' && ib.msg.hasNote ? <p className="m-note">{ib.msg.note}</p> : null}
      {total ? <Groups groups={groups} kind={kind} limit={limit} /> : kind === 'msg' ? (
        <>
          <EmptyState page icon={ICON.bell} title={filtered ? 'Nothing here' : 'No messages yet'} text={ib.msg.emptyText.replace(/^No messages yet\. /, '')} />
          {ib.msg.canConnect ? <button type="button" className="m-btn m-btn-line m-center" onClick={ib.msg.goConnect}>Open Workspace Settings</button> : null}
        </>
      ) : (
        <EmptyState page icon={ICON.bell} title="Nothing here"
          text={kind === 'activity' ? 'No activity yet.' : filtered ? 'No notifications match this filter.' : 'You have no notifications yet.'} />
      )}
      {total > limit ? <LoadMore onClick={() => set({ mInboxN: limit + PAGE })}>Load older</LoadMore> : null}
      {kind === 'activity' && ib.showAudit ? <button type="button" className="m-btn m-btn-line m-center" onClick={ib.goLogs}>Open the Activity Log</button> : null}
    </MobileShell>
  );
}
