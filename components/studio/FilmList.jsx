'use client';
// Ideas > To film: approved ideas and new projects made from ideas that have no footage yet, with their scripts. The
// desktop page and the phone screen both show it. Items come from lib/studio/vals-ideas.js (ids.film).
import { useEffect, useRef, useState } from 'react';

const SIZES = [18, 22, 28, 34];
let lastSize = 1; // Kept while the tab is open, so every script opens at the size picked on set.

// Keeps the phone's screen on while a script is open. Browsers drop the lock when the tab is hidden, so ask again.
function useScreenOn() {
  useEffect(() => {
    let lock = null, gone = false;
    const ask = () => {
      if (document.visibilityState !== 'visible' || !navigator.wakeLock) return;
      navigator.wakeLock.request('screen').then((l) => { if (gone) l.release(); else lock = l; }).catch(() => {});
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => { gone = true; document.removeEventListener('visibilitychange', ask); lock?.release().catch(() => {}); };
  }, []);
}

function Reader({ item, close, prev, next }) {
  const ref = useRef(null), body = useRef(null);
  const [size, setSize] = useState(lastSize);
  const resize = (n) => { lastSize = n; setSize(n); };
  useScreenOn();
  useEffect(() => { const d = ref.current; d.showModal(); return () => d.close(); }, []);
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [item.key]);
  return (
    <dialog ref={ref} className="film-reader" aria-label={'Script for ' + item.title} onCancel={(e) => { e.preventDefault(); close(); }}>
      <header>
        <button type="button" onClick={close}>Close</button>
        <span role="group" aria-label="Text size">
          <button type="button" aria-label="Smaller text" disabled={size === 0} onClick={() => resize(size - 1)}>A−</button>
          <button type="button" aria-label="Larger text" disabled={size === SIZES.length - 1} onClick={() => resize(size + 1)}>A+</button>
        </span>
      </header>
      <div ref={body} className="film-script" tabIndex={0} style={{ fontSize: SIZES[size] }}>
        <h2>{item.title}</h2>
        {item.hook ? <p className="film-hook">{item.hook}</p> : null}
        {item.beats.map((b, n) => (
          <section key={n}><h3>{[b.time, b.label].filter(Boolean).join(' · ')}</h3><p>{b.text}</p></section>
        ))}
        {item.beats.length ? null : <p>No script yet.</p>}
      </div>
      <footer>
        <button type="button" disabled={!prev} onClick={prev}>Previous</button>
        {item.add ? <button type="button" className="film-go" onClick={() => { close(); item.add(); }}>Add footage</button> : null}
        <button type="button" disabled={!next} onClick={next}>Next</button>
      </footer>
    </dialog>
  );
}

export default function FilmList({ f }) {
  const [reading, setReading] = useState('');
  const at = f.items.findIndex((i) => i.key === reading);
  const go = (n) => (f.items[n] ? () => setReading(f.items[n].key) : null);
  return (
    <section aria-label="To film" className="film">
      <p className="film-note" role="status">{f.summary}</p>
      {f.items.length ? (
        <ul>
          {f.items.map((i) => (
            <li key={i.key} data-over={i.drop?.over ? '' : undefined} onDragOver={i.drop?.onDragOver} onDragLeave={i.drop?.onDragLeave} onDrop={i.drop?.onDrop}>
              <p className="film-meta">{i.meta}</p>
              <h3><button type="button" onClick={() => setReading(i.key)}>{i.title}</button></h3>
              {i.hook ? <p className="film-hook">{i.hook}</p> : null}
              <p className="film-first">{i.first}</p>
              <div>
                <button type="button" aria-label={'Read script: ' + i.title} onClick={() => setReading(i.key)}>Read script</button>
                {i.add ? <button type="button" className="film-go" aria-label={'Add footage: ' + i.title} onClick={i.add}>Add footage</button> : null}
                <button type="button" aria-label={i.openLabel + ': ' + i.title} onClick={i.open}>{i.openLabel}</button>
              </div>
              {i.drop?.over ? <span aria-hidden="true" className="film-drop">Drop footage to send it to editing</span> : null}
            </li>
          ))}
        </ul>
      ) : <div className="film-empty"><strong>{f.emptyTitle}</strong><p>{f.emptyText}</p></div>}
      {at >= 0 ? <Reader item={f.items[at]} close={() => setReading('')} prev={go(at - 1)} next={go(at + 1)} /> : null}
    </section>
  );
}
