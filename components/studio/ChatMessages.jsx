'use client';
// The Daily assistant's message list. Shared by the desktop view (StudioView.jsx) and the phone screen (mobile/Daily.jsx).
import { Fragment } from 'react';
import { css } from '@/lib/studio/css';
import { RichText, Thinking, Steps, MsgActions } from './ChatKit';

export default function ChatMessages({ V }) {
  return (
    <ol aria-label="Conversation" aria-live="polite" aria-busy={V.chat.busy ? 'true' : 'false'} style={css("max-width: 760px; margin: 0 auto; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 24px")}>
      {(V.chat.msgs || []).map((mg, mg__i) => (
        <Fragment key={mg__i}>
          <li style={css(mg.wrapStyle)}>
            {mg.isUser ? (
              <>
                <p style={css("margin: 0; max-width: 520px; padding: 12px 16px; border-radius: 18px 18px 4px 18px; background: var(--chip-2); font-size: 15px; line-height: 1.5; color: var(--ink)")}>{mg.text}</p>
              </>
            ) : null}
            {" "}
            {mg.isAi ? (
              <>
                <span aria-hidden="true" style={css(V.chat.markSm)}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4zM19 17l.8 2.2L22 20l-2.2.8L19 23l-.8-2.2L16 20l2.2-.8z"></path>
                  </svg>
                </span>
                {" "}
                <div className={mg.isLast ? 'fb-aimsg fb-aimsg-last' : 'fb-aimsg'} style={css("flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 12px")}>
                  {/* app: model replies: Thinking block, tool steps, then the reply as light markdown (ChatKit.jsx) */}
                  {mg.thinking ? <Thinking t={mg.thinking} /> : null}
                  {mg.steps.length ? <Steps steps={mg.steps} /> : null}
                  {mg.waiting ? <p className="fb-shimmer" style={css("margin: 6px 0 0; font-size: 15px; font-weight: 600")}>{mg.waiting}</p> : null}
                  {mg.rich ? <RichText text={mg.rich} live={mg.live} /> : null}
                  {/* app: rule-based replies keep the single paragraph */}
                  {mg.text ? <p style={css("margin: 0; font-size: 15px; line-height: 1.6; color: var(--ink-2)")}>{mg.text}</p> : null}
                  {(mg.blocks || []).map((bk, bk__i) => (
                    <Fragment key={'bk' + bk__i}>
                      {bk.isList ? (
                        <ul style={css(bk.style)}>
                          {(bk.items || []).map((li, li__i) => (<li key={li__i}>{li}</li>))}
                        </ul>
                      ) : (
                        <p style={css(bk.style)}>{bk.text}</p>
                      )}
                    </Fragment>
                  ))}
                  {/* app: assistant proposals; only the member's click on the button creates anything */}
                  {(mg.cards || []).map((pc, pc__i) => (
                    <section key={'pc' + pc__i} aria-label={pc.kindLabel + ': ' + pc.title} style={css(pc.cardStyle)}>
                      <span style={css("font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted-2)")}>{pc.kindLabel}</span>
                      <span style={css("font-size: 15px; font-weight: 600; line-height: 1.4; color: var(--ink); overflow-wrap: anywhere")}>{pc.title}</span>
                      {pc.fields.length ? (
                        <dl style={css("margin: 0; display: grid; grid-template-columns: max-content 1fr; gap: 4px 14px; font-size: 13px; line-height: 1.4")}>
                          {pc.fields.map((f, f__i) => (
                            <Fragment key={f__i}>
                              <dt style={css("color: var(--muted-2)")}>{f.label}</dt>
                              <dd style={css("margin: 0; color: var(--ink-2); overflow-wrap: anywhere")}>{f.value}</dd>
                            </Fragment>
                          ))}
                        </dl>
                      ) : null}
                      {pc.hasLines ? (
                        <ul style={css("margin: 0; padding: 0 0 0 18px; display: flex; flex-direction: column; gap: 4px; font-size: 13px; line-height: 1.45; color: var(--ink-2); overflow-wrap: anywhere")}>
                          {pc.lines.map((ln, ln__i) => (<li key={ln__i}>{ln}</li>))}
                        </ul>
                      ) : null}
                      <div style={css("display: flex; align-items: center; gap: 12px; flex-wrap: wrap")}>
                        {pc.href ? <a href={pc.href} style={css(pc.btnStyle)}>{pc.btnLabel}</a> : <button type="button" onClick={pc.act} disabled={pc.disabled} aria-disabled={pc.disabled ? 'true' : 'false'} style={css(pc.btnStyle)}>{pc.btnLabel}</button>}
                        <span style={css("font-size: 12px; color: var(--muted-2)")}>{pc.note}</span>
                      </div>
                    </section>
                  ))}
                  {" "}
                  {mg.hasItems ? (
                    <>
                      <div style={css("display: flex; flex-direction: column; border: 1px solid var(--line-3); border-radius: 16px; background: var(--surface); overflow: hidden")}>
                        {(mg.items || []).map((it, it__i) => (
                          <Fragment key={it__i}>
                            <button type="button" className="row" onClick={it.open} aria-label={it.aria} style={css(it.rowStyle)}>
                              <span style={css("flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px")}>
                                <span style={css("font-size: 14px; font-weight: 600; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis")}>{it.title}</span>
                                {" "}
                                <span style={css("font-size: 12px; font-weight: 400; color: var(--muted-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis")}>{it.meta}</span>
                              </span>
                              {" "}
                              <span style={css(it.tagStyle)}>{it.tag}</span>
                              {" "}
                              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--muted-2)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={css("flex: none")}>
                                <path d="M9 18l6-6-6-6"></path>
                              </svg>
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    </>
                  ) : null}
                  {" "}
                  {mg.hasBullets ? (
                    <>
                      <ul style={css("margin: 0; padding: 0 0 0 18px; display: flex; flex-direction: column; gap: 8px; font-size: 15px; line-height: 1.55; color: var(--ink-2)")}>
                        {(mg.bullets || []).map((bl, bl__i) => (
                          <Fragment key={bl__i}>
                            <li>{bl}</li>
                          </Fragment>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  {" "}
                  {mg.hasFoot ? (
                    <>
                      <p style={css("margin: 0; font-size: 14px; color: var(--muted)")}>{mg.foot}</p>
                    </>
                  ) : null}
                  {mg.actions ? <MsgActions a={mg.actions} /> : null}
                </div>
              </>
            ) : null}
          </li>
        </Fragment>
      ))}
    </ol>
  );
}
