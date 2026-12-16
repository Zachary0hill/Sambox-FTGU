'use client';
// Phone Brand screen (handoff § Screen by screen > Brand, screenshots/Brand*.png).
// Everything shown is the desktop Brand page's own model (V.br, lib/studio/vals-pages.js): the same brands, files,
// colors, fonts, voice, rules and links, behind the same permission gates. New brand and Edit brand open the
// desktop's dialogs (New brand, components/studio/BrandEditor.jsx) over this screen.
import { css } from '@/lib/studio/css';
import SocialIcon from '../SocialIcon';
import { MobileShell, Select, Pill, SectionLabel, EmptyState, Sheet, SheetRow, Icon, ICON } from './ui';
import './studio-pages.css';

const P = {
  pencil: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  upload: 'M12 21V9M7 14l5-5 5 5M5 3h14',
  out: 'M7 17L17 7M8 7h9v9',
  palette: 'M12 22a10 10 0 1 1 10-10c0 2.8-2.2 4-4 4h-2.5a1.5 1.5 0 0 0-1 2.6c.6.6.5 1.6-.2 2.2-.6.5-1.4.9-2.3 1.2z'
};
const EXT_TONE = { PDF: 'red', ZIP: 'blue', RAR: 'blue', DOC: 'blue', DOCX: 'blue', TXT: 'blue', PNG: 'violet', JPG: 'violet', JPEG: 'violet', SVG: 'violet', WEBP: 'violet', GIF: 'violet', XLS: 'green', XLSX: 'green', CSV: 'green', AI: 'coral', PSD: 'coral', FIG: 'coral', MP4: 'pink', MOV: 'pink' };

const dots = (t) => String(t || '').replace(/\s+·\s+/g, ' · ');
const extOf = (name) => { const m = /\.([A-Za-z0-9]{1,5})$/.exec(String(name || '')); return m ? m[1].toUpperCase() : 'FILE'; };

// The desktop's tile style carries the brand color and the text color that reads on it.
function Tile({ tile, size, children }) {
  const st = css(tile) || {};
  return <span className="m-br-tile" data-size={size} aria-hidden="true" style={{ background: st.background, color: st.color }}>{children}</span>;
}

function Section({ id, title, action, children }) {
  return (
    <section id={id} className="m-section m-br-sec" aria-label={title}>
      <SectionLabel action={action}>{title}</SectionLabel>
      {children}
    </section>
  );
}

function RuleList({ items }) {
  return (
    <ul className="m-listcard m-plain m-br-list">
      {items.map((ri, i) => {
        const ok = ri.mark === '+', st = css(ri.markStyle) || {};
        return (
          <li key={i} className="m-br-rule">
            <span className="m-br-mark" aria-hidden="true" style={{ background: st.background, color: st.color }}><Icon d={ok ? ICON.check : ICON.x} size={13} sw={3} /></span>
            <span><span className="m-vh">{ok ? 'Do: ' : 'Do not: '}</span>{ri.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default function Brand({ V }) {
  const { s, set, D, A } = V.m;
  const br = V.br;
  const close = () => set({ mSheet: '', mBrandDel: '' });
  const add = br.canAdd ? <button type="button" className="m-btn m-btn-fill" onClick={br.add}><Icon d={ICON.plus} size={16} sw={2.2} />New brand</button> : null;

  if (br.isEmpty) {
    return (
      <MobileShell V={V} back title={V.pg.title} gap="16" actions={add}>
        <EmptyState page icon={P.palette} title={br.emptyTitle} text={br.emptyText} />
      </MobileShell>
    );
  }

  // Voice, do and don't come first in the desktop's rule panels when the brand has any; custom sections follow.
  const kit = (D.brands || []).find((b) => b.name === br.name) || {};
  const hasVoiceRule = (kit.tone || []).length + (kit.dos || []).length + (kit.donts || []).length > 0;
  const voiceRule = hasVoiceRule ? br.rules[0] : null;
  const custom = hasVoiceRule ? br.rules.slice(1) : br.rules;
  const tags = voiceRule ? voiceRule.tags : [];
  const dosDonts = voiceRule ? voiceRule.items : [];
  const sponsor = br.kind === 'Sponsor';
  const voiceTitle = sponsor ? 'Talking points' : 'Voice and tone';
  const longVoice = br.voicePrompt.length > 220 || br.voicePrompt.indexOf('\n') >= 0;
  const accent = /^#[0-9a-f]{6}$/i.test(kit.color || '') ? kit.color.toUpperCase() : '';
  const items = br.groups.reduce((all, g) => all.concat(g.items), []);
  const sub = dots(br.sub).replace(/(^|\D)1 linked projects/, '$11 linked project');

  const sections = [['m-br-logos', 'Logos'], ['m-br-colors', 'Colors'], ['m-br-type', 'Typography'], ['m-br-voice', voiceTitle]]
    .concat(dosDonts.length ? [['m-br-rules', 'Do and don’t']] : [], custom.map((rl, i) => ['m-br-custom-' + i, rl.title]), [['m-br-socials', 'Socials'], ['m-br-files', 'Files']]);
  const jump = (id) => {
    const el = id && document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  const manage = (sheet) => (br.canEdit ? <button type="button" aria-haspopup="dialog" onClick={() => set({ mSheet: sheet, mBrandDel: '' })}>Manage</button> : null);
  // Removing a file cannot be undone, so the row asks for a second tap.
  const removeRow = (f, key) => (
    <SheetRow key={key} danger icon={ICON.x} label={s.mBrandDel === key ? 'Tap again to remove ' + f.name : f.removeAria}
      onClick={() => { if (s.mBrandDel !== key) return set({ mBrandDel: key }); close(); f.remove(); }} />
  );

  return (
    <>
      <MobileShell V={V} back title={V.pg.title} gap="16" actions={add}
        toolbar={br.hasPicker ? (
          <Select label="Brand" leadKind="tile" lead={<Tile tile={br.tileLg}>{br.initials}</Tile>} value={br.name}
            onChange={(v) => { const it = items.find((x) => x.name === v); if (it) it.pick(); }}>
            {br.groups.map((g) => (
              <optgroup key={g.title} label={g.title}>
                {g.items.map((it) => <option key={it.name} value={it.name}>{it.name + ' · ' + it.sub}</option>)}
              </optgroup>
            ))}
          </Select>
        ) : null}>

        <section className="m-br-hero" aria-label="Brand summary">
          <div className="m-br-hero-top">
            <Tile tile={br.tileLg} size="64">{br.initials}</Tile>
            <div className="m-br-hero-text">
              <h2>{br.name}</h2>
              <span className="m-br-hero-sub">{sub}</span>
            </div>
          </div>
          <div className="m-br-hero-foot">
            <Pill size="28" tone={sponsor ? 'warning' : 'info'}>{br.kind}</Pill>
            {br.readOnly ? <Pill size="28">Read only</Pill> : null}
            {br.canEdit ? <button type="button" className="m-btn m-btn-line" onClick={br.openEdit}><Icon d={P.pencil} size={16} />Edit brand</button> : null}
          </div>
        </section>

        <Select label="Jump to section" value="" onChange={jump}
          options={[{ value: '', label: 'Jump to a section' }].concat(sections.map((x) => ({ value: x[0], label: x[1] })))} />

        <Section id="m-br-logos" title="Logos" action={manage('brandLogos')}>
          {br.logos.length ? (
            <ul className="m-plain m-br-logos">
              {br.logos.map((lo, i) => (
                <li key={i} className="m-br-logo">
                  <div className="m-br-logo-view">
                    {/* eslint-disable-next-line @next/next/no-img-element -- signed brand file URL, sized by CSS */}
                    {lo.hasUrl ? <img src={lo.url} alt="" loading="lazy" decoding="async" /> : 'Preview unavailable'}
                  </div>
                  <div className="m-br-logo-foot">
                    <span className="m-br-logo-name">{lo.name}</span>
                    <button type="button" className="m-iconbtn" aria-label={lo.aria} onClick={lo.open}><Icon d={P.download} /></button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          {br.logoNote ? <p className="m-note">{br.logoNote}</p> : null}
        </Section>

        <Section id="m-br-colors" title="Colors">
          <ul className="m-plain m-br-colors">
            {br.colors.map((co, i) => {
              const sw = css(co.swatch) || {};
              return (
                <li key={i}>
                  <button type="button" className="m-br-color" aria-label={co.aria} onClick={co.copy}>
                    <span className="m-br-swatch" style={{ background: sw.background, borderBottom: sw.borderBottom }}></span>
                    <span className="m-br-color-text">
                      <span className="m-br-color-name">{co.name}</span>
                      <span className="m-br-color-hex">{co.btn === 'Copied' ? 'Copied' : co.hex}</span>
                    </span>
                  </button>
                </li>
              );
            })}
            {/* A brand with no saved palette still shows its accent color, or a grey swatch when that is not set either. */}
            {!br.colors.length ? (
              <li>
                <button type="button" className="m-br-color" disabled={!accent} aria-label={accent ? 'Copy Primary ' + accent : 'Primary color not set'}
                  onClick={() => A.copyText(accent, 'Copied ' + accent + '.').then((ok) => { if (ok) set({ copied: accent }); })}>
                  <span className="m-br-swatch" style={accent ? { background: accent } : undefined}></span>
                  <span className="m-br-color-text">
                    <span className="m-br-color-name">Primary</span>
                    <span className="m-br-color-hex">{!accent ? 'Not set' : s.copied === accent ? 'Copied' : accent}</span>
                  </span>
                </button>
              </li>
            ) : null}
          </ul>
          {br.colorsNote ? <p className="m-note">{br.colorsNote}</p> : null}
        </Section>

        <Section id="m-br-type" title="Typography">
          {br.fonts.length ? (
            <ul className="m-listcard m-plain m-br-list">
              {br.fonts.map((fo, i) => {
                const st = css(fo.sampleStyle) || {};
                return (
                  <li key={i} className="m-br-font">
                    <span className="m-br-aa" aria-hidden="true" style={{ fontFamily: st.fontFamily, fontWeight: st.fontWeight }}>Aa</span>
                    <span className="m-row-main">
                      <span className="m-row-title">{fo.name}</span>
                      <span className="m-row-sub">{[fo.use, st.fontWeight].filter(Boolean).join(' · ')}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="m-note">{br.fontsNote}</p>}
        </Section>

        <Section id="m-br-voice" title={voiceTitle}>
          {tags.length || br.hasVoicePrompt ? (
            <div className="m-br-card">
              {tags.length ? <ul className="m-br-tags">{tags.map((t, i) => <li key={i} className="m-br-tag">{t}</li>)}</ul> : null}
              {br.hasVoicePrompt ? <p className="m-br-voice">{br.voicePrompt}</p> : null}
              {br.hasVoicePrompt && longVoice ? <button type="button" className="m-br-more" aria-haspopup="dialog" onClick={() => set({ mSheet: 'brandVoice' })}>Read full voice guide</button> : null}
            </div>
          ) : <p className="m-note">{br.rulesNote || 'No voice saved for this brand.'}</p>}
        </Section>

        {dosDonts.length ? <Section id="m-br-rules" title={'Do and don’t'}><RuleList items={dosDonts} /></Section> : null}
        {custom.map((rl, i) => <Section key={i} id={'m-br-custom-' + i} title={rl.title}><RuleList items={rl.items} /></Section>)}

        <Section id="m-br-socials" title="Socials" action={br.canEdit && br.hasSocials ? <button type="button" onClick={br.openEdit}>Edit links</button> : null}>
          {br.hasSocials ? (
            <ul className="m-listcard m-plain m-br-list">
              {br.socials.map((so, i) => (
                <li key={i}>
                  <a className="m-br-social" href={so.url} target="_blank" rel="noopener noreferrer" aria-label={so.openAria}>
                    <SocialIcon id={so.id} size={20} />
                    <span className="m-row-main">
                      <span className="m-row-title">{so.name}</span>
                      <span className="m-row-sub">{so.handle}</span>
                    </span>
                    <Icon d={P.out} size={16} />
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <EmptyState title="No social links added" text={br.socialsNote} />
              {br.canEdit ? <button type="button" className="m-btn m-btn-line m-center" onClick={br.openEdit}>Add links</button> : null}
            </>
          )}
        </Section>

        <Section id="m-br-files" title="Files" action={manage('brandFiles')}>
          {br.assets.length ? (
            <ul className="m-listcard m-plain m-br-list">
              {br.assets.map((ba, i) => {
                // The desktop's meta line starts with the file type; here the type is the tile.
                const parts = dots(ba.meta).split(' · ');
                const typed = /^[A-Z0-9]{1,5}$/.test(parts[0] || '');
                const ext = typed ? parts[0] : extOf(ba.name);
                const meta = (typed ? parts.slice(1) : parts).join(' · ');
                return (
                  <li key={i} className="m-br-file" data-static={ba.canOpen ? undefined : ''}>
                    <span className="m-br-ext" data-tone={EXT_TONE[ext]} aria-hidden="true">{ext.slice(0, 4)}</span>
                    <span className="m-row-main">
                      <span className="m-row-title">{ba.name}</span>
                      {meta ? <span className="m-row-sub">{meta}</span> : null}
                    </span>
                    {ba.canOpen ? <button type="button" className="m-iconbtn" aria-label={ba.aria} onClick={ba.open}><Icon d={P.download} /></button> : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {br.assetsNote ? <p className="m-note">{br.assetsNote}</p> : null}
        </Section>
      </MobileShell>

      {s.mSheet === 'brandVoice' ? (
        <Sheet title={sponsor ? 'Talking points' : 'Voice guide'} full onClose={close} dark={V.dark}>
          <div className="m-sheet-scroll"><p className="m-br-guide">{br.voicePrompt}</p></div>
        </Sheet>
      ) : null}
      {s.mSheet === 'brandLogos' ? (
        <Sheet title="Manage logos" onClose={close} dark={V.dark}>
          <div className="m-sheet-rows">
            <SheetRow icon={P.upload} label="Upload logo files" onClick={() => { close(); br.uploadLogo(); }} />
            {br.logos.filter((lo) => lo.canRemove).map((lo, i) => removeRow(lo, 'logo:' + i))}
          </div>
        </Sheet>
      ) : null}
      {s.mSheet === 'brandFiles' ? (
        <Sheet title="Manage files" onClose={close} dark={V.dark}>
          <div className="m-sheet-rows">
            <SheetRow icon={P.upload} label="Upload files" onClick={() => { close(); br.uploadFile(); }} />
            {br.assets.filter((ba) => ba.canRemove).map((ba, i) => removeRow(ba, 'file:' + i))}
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
