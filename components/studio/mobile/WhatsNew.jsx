'use client';
// Phone What's New screen (handoff § Screen by screen > What's New, screenshots/WhatsNew*.png).
// Releases are the desktop page's own list (V.adm.releases, from lib/studio/releases.js), newest first.
import { MobileShell, Pill, EmptyState, LoadMore } from './ui';
import './admin-b.css';

const FIRST = 3;
const MORE = 10;
const SPARK = 'M12 3l1.9 5.8 5.8 1.9-5.8 1.9L12 18.4l-1.9-5.8-5.8-1.9 5.8-1.9zM19 3v4M21 5h-4';
// "November 30, 2026" to "Nov 30, 2026", as the date chip is drawn.
const shortDate = (long) => String(long || '').replace(/^([A-Za-z]{3})[a-z]*/, '$1');

export default function WhatsNew({ V }) {
  const { s, set } = V.m;
  const releases = (V.adm.isUpdates && V.adm.releases) || [];
  const limit = s.mWnN || FIRST;
  return (
    <MobileShell V={V} back title="What’s New" sub="Updates to SantosStudios, newest first">
      {releases.slice(0, limit).map((r) => (
        <article key={r.id} className="m-wn-card" aria-labelledby={'m-wn-' + r.id}>
          <div className="m-wn-chips">
            <time className="m-pill" dateTime={r.at}>{shortDate(r.date)}</time>
            {r.latest ? <Pill tone="success">New</Pill> : null}
          </div>
          <h2 id={'m-wn-' + r.id}>{r.title}</h2>
          <ul>{r.items.map((it, i) => <li key={i}>{it}</li>)}</ul>
        </article>
      ))}
      {releases.length ? null : <EmptyState page icon={SPARK} title="No updates yet" text="Release notes show here after each update." />}
      {releases.length > limit ? <LoadMore onClick={() => set({ mWnN: limit + MORE })}>Older updates</LoadMore> : null}
    </MobileShell>
  );
}
