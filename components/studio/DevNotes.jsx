'use client';
import DevDecisionInbox from './DevDecisionInbox';
import { readAll } from '@/lib/studio/paging';
import NextImage from 'next/image';
// Dev Notes: the floating "press N anywhere" dock (also opened from Dev notes in the sidebar). A development backlog
// for the workspace: jot down an idea, enhancement or bug while browsing and it is tagged with the page you were on.
// Super Admins share the whole list and are the only ones who resolve. Managers, editors and designers see only the
// notes they wrote and can edit, re-categorise or delete one while it is open (RLS: 20261112000100_dev_notes_team).
// Drag the header to move it (position is remembered), double-click the header to re-centre, arrow keys nudge when
// the grip is focused, Esc closes. Ported from the ZZMEDIA and Parish dashboards.
// Screenshots: paste, drop onto the card, or pick with the paperclip. Up to four per note; large images are downscaled
// in the browser, stored in the private dev-note-shots bucket under <workspace>/<note>/ and shown through signed URLs.
// Keep signed URLs and local blob previews direct with unoptimized images.
/* eslint-disable react-hooks/exhaustive-deps, react-hooks/set-state-in-effect */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { css } from '@/lib/studio/css';
// Below 768px the dock fills the screen as a page (the phone Menu opens it). Phone styles: ./mobile/admin-b.css.
import { usePhone } from './mobile/usePhone';
import './mobile/admin-b.css';

const CATS = {
  idea: { label: 'Idea', soft: 'var(--amber-soft)', ink: 'var(--amber-ink)', dot: '#E0A526', placeholder: 'Jot down an idea or new tool…' },
  enhancement: { label: 'Enhance', soft: 'var(--violet-soft)', ink: 'var(--violet-ink)', dot: '#9B7BFF', placeholder: 'Note something to improve…' },
  bug: { label: 'Bug', soft: 'var(--red-soft)', ink: 'var(--red-ink)', dot: '#E5484D', placeholder: 'Log a broken button or bug…' },
};
const CAT_ORDER = ['idea', 'enhancement', 'bug'];
const POS_KEY = 'ftgu.devNotes.pos';
const CAT_KEY = 'ftgu.devNotes.cat';
const WIDTH = 420;
const MARGIN = 24;
const MAX_CHARS = 2000; // the note is cut to this on save, so the composer stops here and counts down near it
const COUNT_FROM = 1600;
const LINE_H = 18; // composer line height, px
const INPUT_MAX_H = LINE_H * 7; // the composer grows to seven lines, then scrolls
const CLAMP_LINES = 5; // saved notes collapse past this
const FALLBACK_H = 320;
const DRAG_THRESHOLD = 4;
const SNAP = 16;
const EASE = 'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)';
const SHOTS_BUCKET = 'dev-note-shots';
const MAX_SHOTS = 4;
const MAX_EDGE = 2000; // px; retina screenshots are downscaled to this before upload
const MAX_BYTES = 10 * 1024 * 1024; // the bucket's file_size_limit
const SIGN_TTL = 3600;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];

const sortNotes = (list) => list.slice().sort((a, b) => (a.sort_order - b.sort_order) || (new Date(b.created_at) - new Date(a.created_at)));
const authorOf = (n) => (n.created_by_email || '').split('@')[0] || '';
const pagePath = () => (typeof window === 'undefined' ? '' : window.location.pathname + window.location.search + window.location.hash);
const readJson = (k) => { try { return JSON.parse(window.localStorage.getItem(k) || 'null'); } catch { return null; } };
const writeJson = (k, v) => { try { if (v == null) window.localStorage.removeItem(k); else window.localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };
const isInteractive = (t) => t instanceof Element && !!t.closest('button, a, input, textarea, select, [contenteditable="true"], [data-no-drag]');
const hasFiles = (e) => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
const imageFiles = (list) => Array.from(list || []).filter((f) => f && IMAGE_TYPES.includes(f.type));

// Reads an image file, downscales anything over MAX_EDGE on its long side (or over the bucket limit) and returns
// { blob, type, ext, w, h }. GIFs keep their bytes so they still animate; everything else that shrinks becomes WebP.
async function prepImage(file) {
  const bitmap = await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Not a readable image')); };
    img.src = url;
  });
  const w = bitmap.naturalWidth, h = bitmap.naturalHeight;
  const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
  const keep = file.type === 'image/gif' || (scale === 1 && file.size <= MAX_BYTES);
  if (keep) {
    if (file.size > MAX_BYTES) throw new Error('That image is over 10 MB');
    return { blob: file, type: file.type, ext: extOf(file.type), w, h };
  }
  const cw = Math.round(w * scale), ch = Math.round(h * scale);
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, cw, ch);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
  if (!blob) throw new Error('Could not process that image');
  if (blob.size > MAX_BYTES) throw new Error('That image is over 10 MB');
  return { blob, type: 'image/webp', ext: 'webp', w: cw, h: ch };
}
const extOf = (type) => ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' }[type] || 'png');
const shotsOf = (n) => (Array.isArray(n.attachments) ? n.attachments : []);
// Phone card: "Nov 30" and the section a note was logged on ("/admin/workload?x" reads "Workload").
const dayOf = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const pageOf = (path) => { const seg = String(path || '').split(/[?#]/)[0].split('/').filter(Boolean).pop() || 'Home'; return seg.charAt(0).toUpperCase() + seg.slice(1).replace(/-/g, ' '); };

const P = (d, extra) => <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={css(extra)}><path d={d} /></svg>;
const I = {
  terminal: 'M4 17l6-6-6-6M12 19h8',
  close: 'M18 6L6 18M6 6l12 12',
  circle: 'M12 2a10 10 0 100 20 10 10 0 000-20z',
  check: 'M22 11.08V12a10 10 0 11-5.93-9.14M22 4L12 14.01l-3-3',
  trash: 'M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2',
  enter: 'M9 10l-5 5 5 5M20 4v7a4 4 0 01-4 4H4',
  bulb: 'M15 14c.2-1 .7-1.7 1.5-2.5A6 6 0 106.5 11.5c.8.8 1.3 1.5 1.5 2.5M9 18h6M10 22h4',
  sparkle: 'M9.9 2.1l1.6 4.4 4.4 1.6-4.4 1.6-1.6 4.4-1.6-4.4L3.9 8.1l4.4-1.6zM19 14l.9 2.1 2.1.9-2.1.9L19 20l-.9-2.1L16 17l2.1-.9z',
  bug: 'M8 2l1.88 1.88M14.12 3.88L16 2M9 7.13v-1a3.003 3.003 0 116 0v1M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 014-4h4a4 4 0 014 4v3c0 3.3-2.7 6-6 6zM12 20v-9M6.53 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M17.47 9c1.93-.2 3.53-1.9 3.53-4M22 13h-4M20.97 21c0-2.1-1.6-3.9-3.8-4',
  clip: 'M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48',
  image: 'M3 5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2zM8.5 10a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM21 15l-5-5L5 21',
  left: 'M15 18l-6-6 6-6',
  right: 'M9 18l6-6-6-6',
  down: 'M6 9l6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  tick: 'M20 6L9 17l-5-5',
};
const CAT_ICON = { idea: I.bulb, enhancement: I.sparkle, bug: I.bug };

// ── Drag: the card's position lives in one place, a translate3d on the card, written straight to the DOM. React
// never renders left/top, so re-renders (realtime refreshes, typing) cannot fight the drag. First open is centred;
// after a drag the spot is remembered and clamped to the viewport whenever the window or the card resizes. ──
function useDrag(cardRef) {
  const [dragging, setDragging] = useState(false);
  const pos = useRef(null);
  const custom = useRef(false); // true once the user has moved it (or a saved spot was restored)
  const drag = useRef(null);
  const timer = useRef(0);

  const bounds = () => {
    const el = cardRef.current;
    const w = (el && el.offsetWidth) || WIDTH, h = (el && el.offsetHeight) || FALLBACK_H;
    return { w, h, maxX: Math.max(MARGIN, window.innerWidth - w - MARGIN), maxY: Math.max(MARGIN, window.innerHeight - h - MARGIN) };
  };
  const clamp = (p) => { const b = bounds(); return { x: Math.min(Math.max(MARGIN, p.x), b.maxX), y: Math.min(Math.max(MARGIN, p.y), b.maxY) }; };
  const centre = () => { const b = bounds(); return clamp({ x: Math.round((window.innerWidth - b.w) / 2), y: Math.round((window.innerHeight - b.h) / 2) }); };
  const snap = (p) => {
    const b = bounds();
    let { x, y } = p;
    if (Math.abs(x - MARGIN) <= SNAP) x = MARGIN; else if (Math.abs(x - b.maxX) <= SNAP) x = b.maxX;
    if (Math.abs(y - MARGIN) <= SNAP) y = MARGIN; else if (Math.abs(y - b.maxY) <= SNAP) y = b.maxY;
    return { x, y };
  };
  const place = (p, animate) => {
    const el = cardRef.current;
    pos.current = p;
    if (!el) return;
    window.clearTimeout(timer.current);
    el.style.transition = animate ? EASE : 'none';
    el.style.transform = 'translate3d(' + p.x + 'px, ' + p.y + 'px, 0)';
    if (animate) timer.current = window.setTimeout(() => { if (cardRef.current) cardRef.current.style.transition = 'none'; }, 200);
  };
  const commit = (p, animate) => { place(p, animate); custom.current = true; writeJson(POS_KEY, p); };
  const lock = (on) => { if (on) document.documentElement.dataset.floatingDrag = 'true'; else delete document.documentElement.dataset.floatingDrag; };
  const mark = (on) => { const el = cardRef.current; if (!el) return; if (on) el.dataset.dragging = 'true'; else delete el.dataset.dragging; };

  // Place before first paint: the saved spot, else the centre.
  useLayoutEffect(() => {
    const saved = readJson(POS_KEY);
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) { custom.current = true; place(clamp(saved), false); }
    else place(centre(), false);
  }, []);

  // Keep it on screen as the window resizes or the list grows; an unmoved card stays centred.
  useEffect(() => {
    const refit = () => { if (drag.current && drag.current.active) return; place(custom.current ? clamp(pos.current || centre()) : centre(), false); };
    window.addEventListener('resize', refit);
    const ro = typeof ResizeObserver !== 'undefined' && cardRef.current ? new ResizeObserver(refit) : null;
    if (ro) ro.observe(cardRef.current);
    return () => { window.removeEventListener('resize', refit); if (ro) ro.disconnect(); };
  }, []);

  useEffect(() => () => { const d = drag.current; if (d && d.active) lock(false); if (d && d.raf) cancelAnimationFrame(d.raf); drag.current = null; window.clearTimeout(timer.current); }, []);

  const finish = (handle, pointerId, cancelled) => {
    const d = drag.current;
    if (!d || d.pointerId !== pointerId) return;
    if (d.raf) cancelAnimationFrame(d.raf);
    drag.current = null;
    try { if (handle && handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId); } catch { /* released */ }
    if (!d.active) return;
    lock(false); mark(false); setDragging(false);
    if (cancelled) { place(d.base, true); return; }
    const landed = clamp({ x: d.base.x + (d.pendingX - d.startX), y: d.base.y + (d.pendingY - d.startY) });
    const s = snap(landed);
    commit(s, s.x !== landed.x || s.y !== landed.y);
  };

  useEffect(() => {
    if (!dragging) return;
    const onKey = (e) => { if (e.key !== 'Escape' || !drag.current) return; e.preventDefault(); e.stopImmediatePropagation(); finish(null, drag.current.pointerId, true); };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dragging]);

  const onPointerDown = (e) => {
    if ((e.button !== 0 && e.pointerType === 'mouse') || isInteractive(e.target) || drag.current) return;
    const el = cardRef.current; if (!el) return;
    window.clearTimeout(timer.current); el.style.transition = 'none';
    const base = pos.current || centre();
    place(base, false);
    drag.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, base, pendingX: e.clientX, pendingY: e.clientY, raf: 0, active: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    e.preventDefault();
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    d.pendingX = e.clientX; d.pendingY = e.clientY;
    if (!d.active) {
      if (Math.hypot(d.pendingX - d.startX, d.pendingY - d.startY) < DRAG_THRESHOLD) return;
      d.active = true; lock(true); mark(true); setDragging(true);
    }
    if (d.raf) return;
    d.raf = requestAnimationFrame(() => {
      const dd = drag.current;
      if (!dd) return;
      dd.raf = 0;
      place(clamp({ x: dd.base.x + (dd.pendingX - dd.startX), y: dd.base.y + (dd.pendingY - dd.startY) }), false);
    });
  };
  const reset = () => { custom.current = false; writeJson(POS_KEY, null); place(centre(), true); };
  const onKeyDown = (e) => {
    if (isInteractive(e.target)) return;
    const step = 8 * (e.shiftKey ? 4 : 1);
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    const p = pos.current || centre();
    commit(clamp({ x: p.x + dx, y: p.y + dy }), false);
  };

  return {
    dragging,
    handleProps: {
      onPointerDown, onPointerMove,
      onPointerUp: (e) => finish(e.currentTarget, e.pointerId, false),
      onPointerCancel: (e) => finish(e.currentTarget, e.pointerId, true),
      // Losing capture mid-drag (focus change, devtools) keeps the card where it is rather than throwing it back.
      onLostPointerCapture: (e) => finish(null, e.pointerId, false),
      onDoubleClick: (e) => { if (isInteractive(e.target)) return; e.preventDefault(); reset(); },
    },
    gripKeyDown: onKeyDown,
  };
}

// Opens the dock from anywhere (the sidebar button), without prop drilling through the generated view.
const OPEN_EVENT = 'ftgu:dev-notes-open';
export const openDevNotes = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_EVENT)); };

// ── Hotkey owner: bare "n" toggles the dock. Cmd/Ctrl/Alt+N stay with the browser, typing never triggers it. ──
export default function DevNotes({ sb, me, workspaceId, admin, people, projects, navigation }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key.toLowerCase() !== 'n' || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const t = e.target, tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      setOpen((v) => !v);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  if (!open) return null;
  return <DevNotesCard people={people} projects={projects.filter(row => !row.archived)} sections={navigation.map(item => item.id)} sb={sb} me={me} workspaceId={workspaceId} admin={!!admin} onClose={() => setOpen(false)} />;
}

// A saved note's text: keeps its line breaks, collapses past CLAMP_LINES with a Show more toggle. The toggle only
// appears when the text really is cut, re-measured if the card width changes.
function NoteText({ text, resolved }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return undefined;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    return () => { if (ro) ro.disconnect(); };
  }, [text, open]);
  return (
    <div style={css('flex: 1; min-width: 0;')}>
      <p ref={ref} style={css('margin: 0; font-size: 12.5px; font-weight: 500; line-height: 1.4; white-space: pre-wrap; overflow-wrap: anywhere; ' + (open ? '' : 'display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: ' + CLAMP_LINES + '; overflow: hidden; ') + (resolved ? 'color: var(--muted); text-decoration: line-through;' : ''))}>{text}</p>
      {cut || open ? <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} style={css('display: block; margin-top: 2px; padding: 2px 0; border: 0; background: transparent; color: var(--muted); font-size: 11.5px; font-weight: 600; cursor: pointer;')}>{open ? 'Show less' : 'Show more'}</button> : null}
    </div>
  );
}

function DevNotesCard({ sb, me, workspaceId, admin, onClose, people, projects, sections }) {
  // Super Admins can change any note; everyone else only their own open ones (RLS enforces the same).
  const canEdit = (n) => admin || (!n.is_resolved && n.created_by === me.id);
  const [decisions, setDecisions] = useState(false);
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [fading, setFading] = useState(() => new Set());
  const [showDone, setShowDone] = useState(false);
  const [cat, setCat] = useState('idea');
  const [value, setValue] = useState('');
  const [pending, setPending] = useState([]); // images waiting for Log: [{ id, blob, type, ext, w, h, url }]
  const [urls, setUrls] = useState({}); // storage path -> displayable URL (signed, or the local blob just uploaded)
  const [dragOver, setDragOver] = useState(false);
  const [lightbox, setLightbox] = useState(null); // { noteId, index }
  const [roomy, setRoomy] = useState(false); // the text outgrew one line, so the controls drop to their own row
  const phone = usePhone();
  const [composing, setComposing] = useState(false); // phone: the composer shows after New note
  const cardRef = useRef(null);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const dragDepth = useRef(0);
  const signedAt = useRef(new Map()); // path -> ms when signed; re-sign after 50 minutes
  const { dragging, handleProps, gripKeyDown } = useDrag(cardRef);

  useEffect(() => { const saved = readJson(CAT_KEY); if (CATS[saved]) setCat(saved); }, []);
  // On a phone the keyboard stays down until New note is pressed.
  useEffect(() => { if (inputRef.current && !phone) inputRef.current.focus(); }, []);
  useEffect(() => { if (composing && inputRef.current) inputRef.current.focus(); }, [composing]);
  // Phone page: it stops above the tab bar, and a tap on the tab bar (the only thing left outside it) closes it.
  useLayoutEffect(() => {
    const bar = phone ? document.querySelector('.m-tabbar') : null;
    if (cardRef.current) cardRef.current.style.setProperty('--m-dn-bottom', (bar ? bar.offsetHeight : 0) + 'px');
  }, [phone]);
  useEffect(() => {
    if (!phone) return undefined;
    const onTap = (e) => { if (e.target instanceof Element && !e.target.closest('[data-dev-notes]')) onClose(); };
    document.addEventListener('click', onTap, true);
    return () => document.removeEventListener('click', onTap, true);
  }, [phone, onClose]);
  useEffect(() => () => { pending.forEach((p) => URL.revokeObjectURL(p.url)); }, []);

  // Composer height follows the text. Going roomy is sticky until the text is cleared: the wider textarea could fit
  // the text on one line again, and flipping back would make the layout jitter on every keystroke.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const h = el.scrollHeight;
    el.style.height = Math.min(h, INPUT_MAX_H) + 'px';
    el.style.overflowY = h > INPUT_MAX_H ? 'auto' : 'hidden';
    if (!value) setRoomy(false);
    else if (h > LINE_H * 1.5) setRoomy(true);
  }, [value, roomy, composing]);

  const flash = (msg) => { setActionError(msg); window.setTimeout(() => setActionError((c) => (c === msg ? '' : c)), 3500); };
  const unfade = (id) => setFading((c) => { const s = new Set(c); s.delete(id); return s; });

  // ── Screenshots ──
  const addFiles = async (list) => {
    const files = imageFiles(list);
    if (!files.length) { if (list && list.length) flash('Only images can be attached'); return; }
    const room = MAX_SHOTS - pending.length;
    if (room <= 0) { flash('Up to ' + MAX_SHOTS + ' images per note'); return; }
    if (files.length > room) flash('Up to ' + MAX_SHOTS + ' images per note');
    const prepared = [];
    for (const f of files.slice(0, room)) {
      try { const p = await prepImage(f); prepared.push({ ...p, id: 'p' + Date.now() + Math.random().toString(36).slice(2, 6), url: URL.createObjectURL(p.blob) }); }
      catch (err) { flash(err.message || 'Could not read that image'); }
    }
    if (prepared.length) setPending((c) => [...c, ...prepared].slice(0, MAX_SHOTS));
    if (inputRef.current) inputRef.current.focus();
  };
  const dropPending = (id) => setPending((c) => { const p = c.find((x) => x.id === id); if (p) URL.revokeObjectURL(p.url); return c.filter((x) => x.id !== id); });
  const onPaste = (e) => {
    const files = imageFiles(e.clipboardData && e.clipboardData.files);
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  };
  const onDragEnter = (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current += 1; setDragOver(true); };
  const onDragOver = (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; };
  const onDragLeave = (e) => { if (!hasFiles(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragOver(false); };
  const onDrop = (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current = 0; setDragOver(false); addFiles(e.dataTransfer.files); };

  // While the dock is open, a file dropped outside it must not navigate the tab away to the image.
  useEffect(() => {
    const block = (e) => { if (hasFiles(e)) e.preventDefault(); };
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => { window.removeEventListener('dragover', block); window.removeEventListener('drop', block); };
  }, []);

  // Signed URLs for every attachment on screen, batched, reused for 50 minutes. Paths we uploaded ourselves already
  // map to the local blob and are skipped.
  useEffect(() => {
    const now = Date.now();
    const paths = [...new Set(notes.flatMap((n) => shotsOf(n).map((a) => a.path)))]
      .filter((p) => p && !(urls[p] && (!signedAt.current.has(p) || now - signedAt.current.get(p) < 50 * 60 * 1000)));
    if (!paths.length) return;
    let gone = false;
    sb.storage.from(SHOTS_BUCKET).createSignedUrls(paths, SIGN_TTL).then((res) => {
      if (gone || res.error || !res.data) return;
      const next = {};
      res.data.forEach((x) => { if (x.signedUrl) { next[x.path] = x.signedUrl; signedAt.current.set(x.path, now); } });
      if (Object.keys(next).length) setUrls((c) => ({ ...c, ...next }));
    });
    return () => { gone = true; };
  }, [notes, sb]);

  const uploadShots = async (noteId, shots) => {
    const saved = [];
    for (let i = 0; i < shots.length; i++) {
      const s = shots[i];
      const path = workspaceId + '/' + noteId + '/' + Date.now() + '-' + i + '.' + s.ext;
      const up = await sb.storage.from(SHOTS_BUCKET).upload(path, s.blob, { upsert: false, contentType: s.type });
      if (up.error) throw new Error(up.error.message);
      saved.push({ path, w: s.w, h: s.h, local: s.url });
    }
    return saved;
  };

  const removeShot = async (note, index) => {
    const shots = shotsOf(note);
    const target = shots[index];
    if (!target) return;
    const next = shots.filter((_, i) => i !== index);
    setNotes((c) => c.map((n) => (n.id === note.id ? { ...n, attachments: next } : n)));
    setLightbox((lb) => (lb && lb.noteId === note.id ? (next.length ? { noteId: note.id, index: Math.min(index, next.length - 1) } : null) : lb));
    const res = await sb.from('dev_notes').update({ attachments: next }).eq('id', note.id);
    if (res.error) { flash('Could not remove that image'); setNotes((c) => c.map((n) => (n.id === note.id ? { ...n, attachments: shots } : n))); return; }
    sb.storage.from(SHOTS_BUCKET).remove([target.path]).catch(() => {});
  };

  const fetchNotes = useCallback(async (quiet) => {
    if (!quiet) { setLoading(true); setLoadError(''); }
    const res = await readAll(() => sb.from('dev_notes').select('*').eq('workspace_id', workspaceId).order('sort_order').order('created_at', { ascending: false }).order('id'));
    if (res.error) { if (!quiet) { setNotes([]); setLoadError(res.error.message); } }
    else { setNotes(sortNotes(res.data || [])); setFading(new Set()); }
    setLoading(false);
  }, [sb, workspaceId]);

  useEffect(() => { fetchNotes(false); }, [fetchNotes]);

  // Live refresh when another Super Admin changes the list.
  useEffect(() => {
    let t = 0;
    const ch = sb.channel('dev-notes-' + workspaceId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dev_notes', filter: 'workspace_id=eq.' + workspaceId }, () => { clearTimeout(t); t = setTimeout(() => fetchNotes(true), 250); })
      .subscribe();
    return () => { clearTimeout(t); sb.removeChannel(ch); };
  }, [sb, workspaceId, fetchNotes]);

  const stepLightbox = (d) => setLightbox((lb) => {
    if (!lb) return lb;
    const n = notes.find((x) => x.id === lb.noteId);
    const len = n ? shotsOf(n).length : 0;
    return len ? { noteId: lb.noteId, index: (lb.index + d + len) % len } : null;
  });

  // Esc closes, unless a drag owns it (the drag hook stops propagation on its own capture listener) or the lightbox
  // is open, in which case Esc closes the lightbox and arrows step through the note's images.
  useEffect(() => {
    if (dragging) return;
    const onKey = (e) => {
      if (lightbox) {
        if (e.key === 'Escape') { e.preventDefault(); setLightbox(null); }
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); stepLightbox(e.key === 'ArrowRight' ? 1 : -1); }
        return;
      }
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dragging, onClose, lightbox, notes]);

  const pickCat = (c) => { setCat(c); writeJson(CAT_KEY, c); if (inputRef.current) inputRef.current.focus(); };

  // Uploads the pending images under the saved note and writes their paths; returns the row to show.
  const attachShots = async (note, shots) => {
    try {
      const uploaded = await uploadShots(note.id, shots);
      const attachments = uploaded.map(({ path: p, w, h }) => ({ path: p, w, h }));
      setUrls((c) => ({ ...c, ...Object.fromEntries(uploaded.map((u) => [u.path, u.local])) }));
      const upd = await sb.from('dev_notes').update({ attachments }).eq('id', note.id).select().single();
      if (upd.error) throw new Error(upd.error.message);
      return upd.data;
    } catch (err) {
      flash('Note saved, but the images did not upload: ' + (err.message || 'unknown error'));
      return { ...note, attachments: [] };
    }
  };

  // Saves the row first, then uploads any images under its id and writes their paths. The optimistic row shows the
  // local previews straight away; a failed upload keeps the text and reports the images.
  const add = async () => {
    const shots = pending;
    const content = value.trim() || (shots.length ? 'Screenshot' : '');
    if (!content) return;
    setValue(''); setPending([]);
    if (inputRef.current) inputRef.current.focus();
    const path = pagePath() || null;
    const tempId = 'tmp-' + Date.now();
    const top = notes.length ? Math.min(...notes.map((n) => n.sort_order)) : 1;
    const row = { workspace_id: workspaceId, content: content.slice(0, MAX_CHARS), category: cat, priority: 'medium', page_path: path ? path.slice(0, 512) : null, sort_order: top - 1, created_by: me.id, created_by_email: me.email || null };
    const temp = { ...row, id: tempId, is_resolved: false, created_at: new Date().toISOString(), attachments: shots.map((s) => ({ path: s.url, w: s.w, h: s.h })) };
    if (shots.length) setUrls((c) => ({ ...c, ...Object.fromEntries(shots.map((s) => [s.url, s.url])) }));
    setNotes((c) => sortNotes([temp, ...c]));
    const res = await sb.from('dev_notes').insert(row).select().single();
    if (res.error) { flash('Could not save that note: ' + res.error.message); setNotes((c) => c.filter((n) => n.id !== tempId)); shots.forEach((s) => URL.revokeObjectURL(s.url)); return; }
    const saved = shots.length ? await attachShots(res.data, shots) : res.data;
    setNotes((c) => sortNotes(c.map((n) => (n.id === tempId ? saved : n))));
  };

  const resolve = async (note) => {
    const next = !note.is_resolved;
    const prev = notes;
    if (next) { setFading((c) => new Set(c).add(note.id)); setNotes((c) => c.map((n) => (n.id === note.id ? { ...n, is_resolved: true } : n))); }
    else setNotes((c) => sortNotes(c.map((n) => (n.id === note.id ? { ...n, is_resolved: false } : n))));
    const res = await sb.from('dev_notes').update({ is_resolved: next, resolved_at: next ? new Date().toISOString() : null, resolved_by: next ? me.id : null }).eq('id', note.id);
    if (res.error) { flash('Could not update that note'); setNotes(prev); unfade(note.id); return; }
    if (next && !showDone) window.setTimeout(() => { setNotes((c) => c.filter((n) => n.id !== note.id)); unfade(note.id); }, 300);
    else unfade(note.id);
  };

  const cycleCat = async (note) => {
    if (!canEdit(note)) return;
    const nextCat = CAT_ORDER[(CAT_ORDER.indexOf(note.category) + 1) % CAT_ORDER.length];
    setNotes((c) => c.map((n) => (n.id === note.id ? { ...n, category: nextCat } : n)));
    const res = await sb.from('dev_notes').update({ category: nextCat }).eq('id', note.id);
    if (res.error) { flash('Could not change category'); setNotes((c) => c.map((n) => (n.id === note.id ? { ...n, category: note.category } : n))); }
  };

  const remove = async (id) => {
    const prev = notes;
    const paths = shotsOf(prev.find((n) => n.id === id) || {}).map((a) => a.path);
    setNotes((c) => c.filter((n) => n.id !== id));
    setLightbox((lb) => (lb && lb.noteId === id ? null : lb));
    // Files first: an author's storage permission checks that the (open) note still exists, so removing the row
    // first would leave the screenshots orphaned in the bucket. Super Admins could go either way.
    if (paths.length) await sb.storage.from(SHOTS_BUCKET).remove(paths).catch(() => {});
    const res = await sb.from('dev_notes').delete().eq('id', id);
    if (res.error) { flash('Could not delete that note'); setNotes(prev); return; }
  };

  const visible = useMemo(() => notes.filter((n) => showDone || !n.is_resolved), [notes, showDone]);
  const openCount = notes.filter((n) => !n.is_resolved).length;
  const meta = CATS[cat];
  const lbNote = lightbox ? notes.find((n) => n.id === lightbox.noteId) : null;
  const lbShots = lbNote ? shotsOf(lbNote) : [];
  const lbShot = lbShots[lightbox ? lightbox.index : -1] || null;

  const chipStyle = (on, c) => 'display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; cursor: pointer; ' +
    (on ? 'background: ' + c.soft + '; color: ' + c.ink + '; border: 1px solid ' + c.dot + '55;' : 'background: var(--surface-2); color: var(--muted); border: 1px solid var(--line-4);');
  const iconBtn = 'display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; flex: none; border: 0; border-radius: 8px; background: transparent; color: var(--muted); cursor: pointer;';

  return (
    <div data-dev-notes="" style={css('position: fixed; inset: 0; z-index: 90; pointer-events: none;')}>
      <div ref={cardRef} className="fb-devnotes" style={css('position: absolute; left: 0; top: 0; width: ' + WIDTH + 'px; max-width: calc(100vw - ' + MARGIN * 2 + 'px); pointer-events: auto;')}>
        <div role="dialog" aria-label="Dev notes" className="fb-float" data-m-compose={composing ? '' : undefined} onPaste={onPaste} onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}
          style={css('position: relative; display: flex; flex-direction: column; max-height: min(80vh, 720px); border: 1px solid ' + (dragOver ? meta.dot : 'var(--line-4)') + '; border-radius: 18px; background: var(--surface); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,0.06), 0 24px 64px rgba(0,0,0,0.22); overflow: hidden; font-family: var(--font-main);')}>
          {dragOver ? (
            <div aria-hidden="true" style={css('position: absolute; inset: 0; z-index: 2; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; border-radius: 18px; background: color-mix(in srgb, var(--surface) 86%, transparent); backdrop-filter: blur(2px); pointer-events: none;')}>
              <span style={css('display: inline-flex; align-items: center; justify-content: center; width: 48px; height: 48px; border-radius: 14px; background: ' + meta.soft + '; color: ' + meta.ink + ';')}>{P(I.image, 'width: 22px; height: 22px')}</span>
              <p style={css('margin: 0; font-size: 13px; font-weight: 700;')}>Drop to attach</p>
              <p style={css('margin: 0; font-size: 11.5px; color: var(--muted);')}>Up to {MAX_SHOTS} images per note</p>
            </div>
          ) : null}
          {/* Header: the whole strip is the drag handle; buttons opt out. */}
          <div {...(phone ? null : handleProps)} className="m-dn-hd" title={phone ? undefined : 'Drag to move · double-click to re-centre'} style={css('display: flex; align-items: center; gap: 10px; padding: 10px 10px 10px 8px; border-bottom: 1px solid var(--line-3); cursor: grab; user-select: none; touch-action: none; background: var(--surface-2);')}>
            {phone ? <button type="button" className="m-dn-back" aria-label="Back to menu" onClick={onClose}>{P(I.left)}</button> : null}
            <span role="button" tabIndex={0} className="m-dn-desk" onKeyDown={gripKeyDown} aria-label="Move Dev Notes. Arrow keys nudge, Shift for larger steps, double-click re-centres." style={css('display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 24px; border-radius: 6px; color: var(--faint);')}>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="5" r="1.8" /><circle cx="15" cy="5" r="1.8" /><circle cx="9" cy="12" r="1.8" /><circle cx="15" cy="12" r="1.8" /><circle cx="9" cy="19" r="1.8" /><circle cx="15" cy="19" r="1.8" /></svg>
            </span>
            <span className="m-dn-desk" style={css('display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; flex: none; border-radius: 10px; background: var(--inv); color: var(--inv-ink);')}>{P(I.terminal)}</span>
            <div style={css('flex: 1; min-width: 0;')}>
              <h2 style={css('margin: 0; font-size: 14px; font-weight: 700; line-height: 1.2; letter-spacing: -0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;')}>{phone ? 'Dev notes' : 'Dev Notes'}</h2>
              <p style={css('margin: 0; font-size: 11px; line-height: 1.3; color: var(--muted);')}>{phone ? 'Requests and decisions for the build' : openCount === 0 ? 'All clear' : openCount + ' open'}</p>
            </div>
            {!decisions && <button type="button" className="fb-ni m-dn-desk" onClick={() => setShowDone((v) => { if (!v) fetchNotes(true); return !v; })} style={css('min-height: 32px; padding: 0 10px; border: 0; border-radius: 8px; font-size: 11.5px; font-weight: 600; cursor: pointer; ' + (showDone ? 'background: var(--chip); color: var(--ink);' : 'background: transparent; color: var(--muted);'))}>{showDone ? 'Hide done' : 'Show done'}</button>}
            <button type="button" className="fb-ni m-dn-desk" aria-label="Close dev notes" onClick={onClose} style={css(iconBtn)}>{P(I.close)}</button>
            {phone ? <button type="button" className="m-dn-btn m-dn-new" data-fill="" aria-expanded={composing && !decisions} onClick={() => { if (decisions) { setDecisions(false); setComposing(true); } else setComposing((v) => !v); }}>{P(I.plus)}New note</button> : null}
          </div>
          {phone ? (
            <div className="m-dn-tb">
              <label className="m-dn-select">
                <span className="m-vh">Status</span>
                <select value={showDone ? 'all' : 'open'} disabled={decisions} onChange={(e) => { const all = e.target.value === 'all'; if (all) fetchNotes(true); setShowDone(all); }}>
                  <option value="open">{'Open' + (openCount ? ' · ' + openCount : '')}</option>
                  <option value="all">Open and done</option>
                </select>
                <span aria-hidden="true">{P(I.down)}</span>
              </label>
              <label className="m-dn-select">
                <span className="m-vh">View</span>
                <select value={decisions ? 'decisions' : 'notes'} onChange={(e) => { const d = e.target.value === 'decisions'; setDecisions(d); if (d) fetchNotes(true); }}>
                  <option value="notes">Notes</option>
                  <option value="decisions">Decision inbox</option>
                </select>
                <span aria-hidden="true">{P(I.down)}</span>
              </label>
            </div>
          ) : null}

          <div className="fb-dev-modes" role="group" aria-label="Dev Notes view">
            <button type="button" aria-pressed={!decisions} onClick={() => setDecisions(false)}>Notes</button>
            <button type="button" aria-pressed={decisions} onClick={() => { setDecisions(true); fetchNotes(true); }}>Decision inbox</button>
          </div>
          {decisions ? (loadError
            ? <p role="alert">Could not load original notes. {loadError} <button type="button" onClick={() => fetchNotes(false)}>Retry</button></p>
            : <DevDecisionInbox {...{sb, workspaceId, notes, people, projects, sections, me, admin}} />) : <>
          {/* Category chips */}
          <div className="m-dn-cats" style={css('display: flex; align-items: center; gap: 6px; padding: 12px 12px 6px;')}>
            {CAT_ORDER.map((c) => (
              <button key={c} type="button" aria-pressed={cat === c} onClick={() => pickCat(c)} style={css(chipStyle(cat === c, CATS[c]))}>
                {P(CAT_ICON[c], 'width: 12px; height: 12px')}{CATS[c].label}
              </button>
            ))}
          </div>

          {/* Quick add */}
          <form className="m-dn-form" onSubmit={(e) => { e.preventDefault(); add(); }} style={css('margin: 0 12px 8px; display: flex; flex-direction: column; box-sizing: border-box; border: 1px solid ' + (value || pending.length ? meta.dot + '99' : 'var(--border)') + '; border-radius: 12px; background: var(--surface-2);')}>
            <div style={css('display: flex; flex-wrap: wrap; align-items: ' + (roomy ? 'flex-start' : 'center') + '; column-gap: 10px; row-gap: 6px; min-height: 42px; padding: ' + (roomy ? '11px 6px 6px 12px' : '0 6px 0 12px') + ';')}>
              <span aria-hidden="true" style={css('width: 8px; height: 8px; flex: none; border-radius: 999px; background: ' + meta.dot + ';' + (roomy ? ' margin-top: 5px;' : ''))} />
              <textarea ref={inputRef} rows={1} value={value} maxLength={MAX_CHARS} aria-label="Log a dev note" placeholder={pending.length ? 'Add a caption (optional)…' : meta.placeholder} autoComplete="off"
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); add(); }
                  else if (e.key === 'Escape') { if (value) setValue(''); else if (pending.length) pending.forEach((p) => dropPending(p.id)); else onClose(); }
                }}
                style={css('display: block; flex: ' + (roomy ? '1 1 calc(100% - 24px)' : '1 1 0') + '; min-width: 0; margin: 0; border: 0; outline: none; background: transparent; font-size: 13px; line-height: ' + LINE_H + 'px; color: var(--ink); padding: 0; resize: none; overflow-wrap: anywhere;')} />
              {roomy ? (
                <span style={css('flex: 1 1 0; min-width: 0; font-size: 10.5px; color: ' + (value.length >= MAX_CHARS ? 'var(--red-ink)' : 'var(--faint)') + '; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;')}>{value.length >= COUNT_FROM ? value.length + ' / ' + MAX_CHARS : 'Shift + Enter for a new line'}</span>
              ) : null}
              <input ref={fileRef} type="file" accept={IMAGE_TYPES.join(',')} multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
              <button type="button" className="fb-ni" aria-label="Attach a screenshot" title="Attach a screenshot · or paste / drop one" disabled={pending.length >= MAX_SHOTS} onClick={() => fileRef.current && fileRef.current.click()}
                style={css('display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex: none; border: 0; border-radius: 8px; background: transparent; cursor: pointer; color: ' + (pending.length ? meta.ink : 'var(--faint)') + (pending.length >= MAX_SHOTS ? '; opacity: .4; cursor: default' : '') + ';')}>{P(I.clip, 'width: 15px; height: 15px')}</button>
              {value.trim() || pending.length ? (
                <button type="submit" style={css('display: inline-flex; align-items: center; gap: 4px; min-height: 28px; padding: 0 10px; border: 0; border-radius: 8px; background: var(--inv); color: var(--inv-ink); font-size: 11.5px; font-weight: 700; cursor: pointer;')}>Log {P(I.enter, 'width: 12px; height: 12px')}</button>
              ) : (
                <kbd style={css('display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 6px; border: 1px solid var(--line-4); border-radius: 6px; background: var(--chip); color: var(--faint); font-family: var(--font-main); font-size: 10.5px; font-weight: 600;')}>{P(I.enter, 'width: 11px; height: 11px')} Enter</kbd>
              )}
            </div>
            {pending.length ? (
              <div style={css('display: flex; gap: 6px; padding: 0 10px 10px; overflow-x: auto;')}>
                {pending.map((p) => (
                  <span key={p.id} className="fb-devshot" style={css('position: relative; flex: none; width: 64px; height: 48px; border-radius: 8px; overflow: hidden; border: 1px solid var(--line-4); background: var(--chip);')}>
                    <NextImage unoptimized src={p.url} alt="" width={p.w} height={p.h} style={css('display: block; width: 100%; height: 100%; object-fit: cover;')} />
                    <button type="button" aria-label="Remove image" onClick={() => dropPending(p.id)} style={css('position: absolute; top: 3px; right: 3px; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 999px; background: rgba(0,0,0,0.6); color: #fff; cursor: pointer;')}>{P(I.close, 'width: 10px; height: 10px')}</button>
                  </span>
                ))}
              </div>
            ) : null}
          </form>

          {actionError ? <p role="alert" className="m-dn-flash" style={css('margin: 0 12px 8px; padding: 6px 10px; border-radius: 8px; background: var(--red-soft); color: var(--red-ink); font-size: 12px; font-weight: 600;')}>{actionError}</p> : null}

          {/* List */}
          <div className="m-dn-list" style={css('flex: 1; min-height: 120px; overflow-y: auto; padding: 0 12px 12px; display: flex; flex-direction: column; gap: 6px;')}>
            {loading ? (
              <p role="status" style={css('margin: 0; padding: 36px 0; text-align: center; font-size: 12.5px; color: var(--muted);')}>Loading…</p>
            ) : loadError ? (
              <div style={css('padding: 28px 8px; text-align: center;')}>
                <p style={css('margin: 0; font-size: 13.5px; font-weight: 600;')}>Could not load dev notes</p>
                <p style={css('margin: 4px 0 12px; font-size: 12px; color: var(--muted);')}>{loadError}</p>
                <button type="button" onClick={() => fetchNotes(false)} style={css('min-height: 32px; padding: 0 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--ink); font-size: 12px; cursor: pointer;')}>Retry</button>
              </div>
            ) : visible.length === 0 ? (
              <div style={css('padding: 32px 16px; text-align: center;')}>
                <span style={css('display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 14px; background: var(--chip); color: var(--muted); margin-bottom: 10px;')}>{P(I.terminal, 'width: 22px; height: 22px')}</span>
                <p style={css('margin: 0; font-size: 13.5px; font-weight: 600;')}>No dev notes</p>
                <p style={css('margin: 4px auto 0; max-width: 240px; font-size: 12px; line-height: 1.45; color: var(--muted);')}>{admin
                  ? 'Spot something to fix or improve? Jot it down above. It is tagged with the page you are on and shared with every Super Admin.'
                  : 'Spot a bug or something to improve? Jot it down above, and paste or drop a screenshot. It is tagged with the page you are on. Only you and the Super Admins see your notes.'}</p>
              </div>
            ) : visible.map((n) => {
              const c = CATS[n.category] || CATS.idea;
              const author = authorOf(n);
              return (
                <div key={n.id} className="fb-devnote" style={css('position: relative; flex: none; display: flex; align-items: stretch; overflow: hidden; border: 1px solid var(--line-3); border-radius: 12px; background: var(--surface-2); transition: opacity .3s ease;' + (fading.has(n.id) ? ' opacity: 0.4; pointer-events: none;' : ''))}>
                  <span aria-hidden="true" style={css('width: 3px; flex: none; background: ' + c.dot + ';')} />
                  <div style={css('flex: 1; min-width: 0; display: flex; align-items: flex-start; gap: 10px; padding: 9px 8px 9px 10px;')}>
                    {admin ? (
                      <button type="button" aria-label={n.is_resolved ? 'Reopen note' : 'Mark as resolved'} onClick={() => resolve(n)} style={css('flex: none; margin-top: 1px; padding: 0; border: 0; background: transparent; cursor: pointer; color: ' + (n.is_resolved ? 'var(--green-ink)' : 'var(--faint)') + ';')}>{P(n.is_resolved ? I.check : I.circle)}</button>
                    ) : (
                      <span role="img" aria-label={n.is_resolved ? 'Resolved' : 'Open'} title={n.is_resolved ? 'Resolved by a Super Admin' : 'Open · a Super Admin resolves it'} style={css('flex: none; display: inline-flex; margin-top: 1px; color: ' + (n.is_resolved ? 'var(--green-ink)' : 'var(--faint)') + ';')}>{P(n.is_resolved ? I.check : I.circle)}</span>
                    )}
                    <div style={css('flex: 1; min-width: 0;')}>
                      <div style={css('display: flex; align-items: flex-start; gap: 8px;')}>
                        {canEdit(n) ? (
                          <button type="button" aria-label={c.label + ' category, click to change'} title={c.label + ' · click to change'} onClick={() => cycleCat(n)} style={css('flex: none; width: 8px; height: 8px; margin-top: 6px; padding: 0; border: 0; border-radius: 999px; cursor: pointer; background: ' + c.dot + ';')} />
                        ) : <span aria-hidden="true" style={css('flex: none; width: 8px; height: 8px; margin-top: 6px; border-radius: 999px; background: ' + c.dot + ';')} />}
                        <NoteText text={n.content} resolved={n.is_resolved} />
                        {canEdit(n) ? <button type="button" className="fb-devnote-x" aria-label="Delete note" onClick={() => remove(n.id)} style={css('flex: none; padding: 2px; border: 0; background: transparent; cursor: pointer; color: var(--faint); opacity: 0;')}>{P(I.trash, 'width: 13px; height: 13px')}</button> : null}
                      </div>
                      {shotsOf(n).length ? (
                        <div style={css('display: flex; gap: 6px; margin: 6px 0 0 16px; overflow-x: auto;')}>
                          {shotsOf(n).map((a, i) => (
                            <button key={a.path} type="button" aria-label={'Open screenshot ' + (i + 1) + ' of ' + shotsOf(n).length} onClick={() => setLightbox({ noteId: n.id, index: i })}
                              style={css('flex: none; width: 72px; height: 54px; padding: 0; border: 1px solid var(--line-4); border-radius: 8px; overflow: hidden; background: var(--chip); cursor: zoom-in;' + (n.is_resolved ? ' opacity: .6;' : ''))}>
                              {urls[a.path] ? <NextImage unoptimized src={urls[a.path]} alt="" width={a.w} height={a.h} loading="lazy" style={css('display: block; width: 100%; height: 100%; object-fit: cover;')} /> : <span style={css('display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; color: var(--faint);')}>{P(I.image, 'width: 14px; height: 14px')}</span>}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <div style={css('display: flex; align-items: center; gap: 6px; margin-top: 4px; font-size: 10.5px; color: var(--muted); min-width: 0;')}>
                        <span style={css('font-weight: 700; color: ' + c.ink + ';')}>{c.label}</span>
                        {author ? <><span style={css('color: var(--faint);')}>·</span><span style={css('flex: none;')}>{author}</span></> : null}
                        {n.page_path ? <><span style={css('color: var(--faint);')}>·</span><span style={css('overflow: hidden; text-overflow: ellipsis; white-space: nowrap;')} title={n.page_path}>{n.page_path}</span></> : null}
                      </div>
                    </div>
                  </div>
                  {phone ? (
                    <div className="m-dn-note">
                      <div className="m-dn-top">
                        <span className="m-dn-avatar" aria-hidden="true">{(author || '?').slice(0, 1).toUpperCase()}</span>
                        <span className="m-dn-who">{author || 'Unknown'} <span>· {dayOf(n.created_at)}</span></span>
                        <span className="m-dn-pill" data-done={n.is_resolved ? '' : undefined}>{n.is_resolved ? 'Resolved' : 'Open'}</span>
                      </div>
                      <div className="m-dn-body"><NoteText text={n.content} resolved={n.is_resolved} /></div>
                      {shotsOf(n).length ? (
                        <div className="m-dn-shots">
                          {shotsOf(n).map((a, i) => (
                            <button key={a.path} type="button" aria-label={'Open screenshot ' + (i + 1) + ' of ' + shotsOf(n).length} onClick={() => setLightbox({ noteId: n.id, index: i })}>
                              {urls[a.path] ? <NextImage unoptimized src={urls[a.path]} alt="" width={a.w} height={a.h} loading="lazy" /> : P(I.image)}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <div className="m-dn-foot">
                        {admin ? <button type="button" className="m-dn-btn" onClick={() => resolve(n)}>{P(I.tick)}{n.is_resolved ? 'Reopen' : 'Resolve'}</button> : null}
                        {canEdit(n)
                          ? <button type="button" className="m-dn-cat" aria-label={c.label + ' category, tap to change'} onClick={() => cycleCat(n)}><i aria-hidden="true" style={{ background: c.dot }} />{c.label}</button>
                          : <span className="m-dn-cat"><i aria-hidden="true" style={{ background: c.dot }} />{c.label}</span>}
                        {canEdit(n) ? <button type="button" className="m-dn-btn" data-danger="" aria-label="Delete note" onClick={() => remove(n.id)}>{P(I.trash)}</button> : null}
                        {n.page_path ? <span className="m-dn-page" title={n.page_path}>Page: {pageOf(n.page_path)}</span> : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          </>}
        </div>
      </div>

      {/* Lightbox: full-size screenshot over a dim backdrop. Click outside, Esc or the close button dismisses; arrows step. */}
      {lbShot ? (
        <div role="dialog" aria-modal="true" aria-label="Screenshot" onClick={() => setLightbox(null)} style={css('position: absolute; inset: 0; z-index: 5; display: flex; align-items: center; justify-content: center; padding: 32px; background: rgba(0,0,0,0.72); pointer-events: auto; font-family: var(--font-main);')}>
          <div onClick={(e) => e.stopPropagation()} style={css('position: relative; display: flex; flex-direction: column; gap: 10px; max-width: min(1200px, 100%); max-height: 100%;')}>
            {urls[lbShot.path] ? <NextImage unoptimized src={urls[lbShot.path]} alt={lbNote.content} width={lbShot.w} height={lbShot.h} style={css('display: block; max-width: 100%; max-height: calc(100vh - 140px); width: auto; height: auto; object-fit: contain; border-radius: 12px; box-shadow: 0 24px 64px rgba(0,0,0,0.5); background: #111;')} /> : <p style={css('margin: 0; color: #fff;')}>Loading…</p>}
            <div style={css('display: flex; align-items: center; gap: 10px; color: #fff; font-size: 12px;')}>
              <p style={css('flex: 1; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: .85;')}>{lbNote.content}</p>
              {lbShots.length > 1 ? (
                <span style={css('display: inline-flex; align-items: center; gap: 2px;')}>
                  <button type="button" aria-label="Previous screenshot" onClick={() => stepLightbox(-1)} style={css('display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 0; border-radius: 8px; background: rgba(255,255,255,0.12); color: #fff; cursor: pointer;')}>{P(I.left)}</button>
                  <span style={css('min-width: 40px; text-align: center; font-variant-numeric: tabular-nums;')}>{lightbox.index + 1} / {lbShots.length}</span>
                  <button type="button" aria-label="Next screenshot" onClick={() => stepLightbox(1)} style={css('display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 0; border-radius: 8px; background: rgba(255,255,255,0.12); color: #fff; cursor: pointer;')}>{P(I.right)}</button>
                </span>
              ) : null}
              {urls[lbShot.path] ? <a href={urls[lbShot.path]} target="_blank" rel="noreferrer" style={css('color: #fff; opacity: .85; text-decoration: underline;')}>Open</a> : null}
              {String(lbNote.id).startsWith('tmp-') || !canEdit(lbNote) ? null : <button type="button" onClick={() => removeShot(lbNote, lightbox.index)} style={css('min-height: 28px; padding: 0 10px; border: 0; border-radius: 8px; background: rgba(229,72,77,0.25); color: #fff; font-size: 11.5px; font-weight: 600; cursor: pointer;')}>Remove</button>}
              <button type="button" aria-label="Close screenshot" onClick={() => setLightbox(null)} style={css('display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 0; border-radius: 8px; background: rgba(255,255,255,0.12); color: #fff; cursor: pointer;')}>{P(I.close)}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
