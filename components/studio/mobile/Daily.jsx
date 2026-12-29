'use client';
// Phone Daily screen (handoff § Screen by screen > Daily · AI chat, screenshots/Main*.png).
// The tiles, quick asks, composer and conversation are the desktop assistant's own (V.chat, lib/studio/vals-pages.js).
// After the first message the greeting and tiles give way to the conversation (handoff Open question 6).
import { css } from '@/lib/studio/css';
import { ModelPicker, ModeToggle, ChatScroll } from '../ChatKit';
import ChatMessages from '../ChatMessages';
import { MobileShell, Sheet, EmptyState, Icon, ICON } from './ui';

const P = {
  spark: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1',
  mic: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3',
  up: 'M12 19V5M5 12l7-7 7 7',
  stop: 'M7 7h10v10H7z',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'
};

// Two-column tiles are 165px wide: the long desktop labels get their short form.
const SHORT = { 'Tasks & reminders': 'Tasks', 'Project video views': 'Video views' };

function Tile({ c }) {
  return (
    <li className="m-stat m-dtile">
      <span className="m-dtile-top">
        <span className="m-stat-label">{SHORT[c.label] || c.label}</span>
        <span className="m-dtile-ico" aria-hidden="true" style={css(c.iconStyle)}><Icon d={c.icon} size={14} /></span>
      </span>
      <span className="m-stat-fig">{c.value}</span>
      {c.isBar ? <span className="m-bar" aria-hidden="true"><span style={css(c.barStyle)}></span></span> : null}
      {c.isSeg ? <span className="m-bar m-bar-gap" aria-hidden="true">{c.segs.map((sg, i) => <span key={i} style={css(sg.style)}></span>)}</span> : null}
      {c.isChips ? <span className="m-bar m-bar-gap" aria-hidden="true">{c.chips.slice(0, 12).map((ch, i) => <span key={i} style={css(ch.style)}></span>)}</span> : null}
      {c.isSpark ? (
        <svg className="m-dtile-spark" viewBox="0 0 120 24" preserveAspectRatio="none" aria-hidden="true">
          <polyline points={c.spark} fill="none" stroke={c.sparkColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"></polyline>
        </svg>
      ) : null}
      {!c.isBar && !c.isSeg && !c.isChips && !c.isSpark ? <span className="m-bar" aria-hidden="true"></span> : null}
      <span className="m-stat-cap">{String(c.sub).replace(/^Tracked project videos · /, '')}</span>
    </li>
  );
}

function Composer({ c }) {
  return (
    <form className="m-composer" onSubmit={(e) => { e.preventDefault(); c.send(); }}>
      <label className="m-vh" htmlFor="m-chat-input">Message the studio assistant</label>
      <textarea id="m-chat-input" rows={Math.min(5, c.rows)} placeholder={c.placeholder} value={c.draft} onChange={c.onDraft} onKeyDown={c.onKey} enterKeyHint="send"></textarea>
      <div className="m-composer-row">
        {c.hasPicker ? <ModelPicker p={c.picker} /> : null}
        {c.hasMode ? <ModeToggle m={c.modeCtl} /> : null}
        <span className="m-grow"></span>
        <button type="button" className="m-iconbtn" aria-label={c.dictateLabel} aria-pressed={c.dictating ? 'true' : 'false'} data-on={c.dictating ? '' : undefined} onClick={c.dictate}>
          <Icon d={P.mic} size={20} />
        </button>
        {c.busy
          ? <button type="button" className="m-composer-send" aria-label="Stop" onClick={c.stop}><Icon d={P.stop} size={18} /></button>
          : <button type="submit" className="m-composer-send" aria-label="Send" data-empty={c.draft.trim() ? undefined : ''}><Icon d={P.up} size={20} sw={2.2} /></button>}
      </div>
    </form>
  );
}

export default function Daily({ V }) {
  const { s, set } = V.m;
  const c = V.chat;
  const sheet = s.mSheet === 'chats';
  const close = () => set({ mSheet: '' });
  const date = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <>
      <MobileShell V={V} title="Daily" gap="20" sub={c.hasMsgs ? c.subtitle : date}
        lead={<Icon d={P.spark} size={18} />}
        actions={<>
          {c.hasMsgs ? <button type="button" className="m-iconbtn" aria-label="New chat" onClick={c.newChat}><Icon d={P.edit} size={20} /></button> : null}
          <button type="button" className="m-iconbtn" aria-label="Chat history" onClick={() => set({ mSheet: 'chats' })}><Icon d={P.history} size={20} /></button>
          {V.readOnly ? null : <button type="button" className="m-iconbtn" aria-label="AI settings" onClick={c.settings.show}><Icon d={P.gear} size={20} /></button>}
        </>}
        scrollProps={c.hasMsgs ? { 'data-chat': '' } : { 'data-composer': '' }}
        floating={<div className="m-composer-dock"><Composer c={c} /></div>}>
        {c.hasMsgs ? (
          <ChatScroll chatKey={c.subtitle} style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '16px 16px 164px', boxSizing: 'border-box' }}>
            <ChatMessages V={V} />
          </ChatScroll>
        ) : (
          <>
            <h2 className="m-greeting">{c.greeting}</h2>
            <ul className="m-statgrid m-plain" aria-label="Today at a glance">
              {c.cards.map((k) => <Tile key={k.label} c={k} />)}
            </ul>
            <section className="m-section" aria-labelledby="m-quick">
              <h2 id="m-quick" className="m-label"><span>Quick asks</span></h2>
              <div className="m-quickgrid">
                {c.quick.map((q) => (
                  <button key={q.label} type="button" className="m-quick" onClick={q.pick}>
                    <span className="m-quick-ico" aria-hidden="true" style={css(q.tileStyle)}><Icon d={q.icon} size={16} /></span>
                    <span>{q.label}</span>
                  </button>
                ))}
              </div>
            </section>
          </>
        )}
      </MobileShell>
      {sheet ? (
        <Sheet title="Chat history" onClose={close} dark={V.dark}
          foot={<button type="button" className="m-btn m-btn-fill m-btn-lg" onClick={() => { c.newChat(); close(); }}>New chat</button>}>
          <label className="m-search">
            <span className="m-vh">Search chats</span>
            <Icon d={ICON.search} />
            <input type="search" placeholder="Search chats" value={s.chatQ || ''} onChange={c.onSearch} />
          </label>
          {c.noHistory ? <EmptyState title="No chats yet" text="Ask a question and it is saved here." /> : c.groups.map((g) => (
            <section key={g.title} className="m-sheet-group">
              <h3 className="m-label"><span>{g.title}</span></h3>
              <div className="m-sheet-rows">
                {g.items.map((it, i) => (
                  <button key={i} type="button" className="m-sheet-row m-chatrow" aria-current={it.current} onClick={() => { it.pick(); close(); }}>
                    <span className="m-row-main">
                      <span className="m-row-title">{it.title}</span>
                      {it.preview ? <span className="m-row-sub">{it.preview}</span> : null}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </Sheet>
      ) : null}
    </>
  );
}
