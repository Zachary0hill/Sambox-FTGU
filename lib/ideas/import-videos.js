// Projects > Import videos: the same documents as the Ideas import, read as videos that are already filmed.
import { isMetaLine, parseIdeaDocument } from './import-document';

export const VIDEO_LIMIT = 100; // public.import_board_projects enforces the same number.
export const VIDEO_TEMPLATE = 'Title,Description,Script,Type,Deadline\n"Man to man, part 1",Two creators compare hoodies,"Which one would you wear? This one is heavier.",Shortform,2026-12-15\nStudio tour,Walk through the print floor,,YouTube Video,\n';

const key = text => String(text || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// What people type for the three built-in content types. Anything else has to match a type's name.
const TYPE_WORDS = {
  shortform: ['short', 'shorts', 'shortform', 'shortformvideo', 'reel', 'reels', 'tiktok', 'tiktoks', 'youtubeshort', 'youtubeshorts', 'podcastclip', 'clip'],
  youtube_video: ['long', 'longform', 'longformvideo', 'youtube', 'youtubevideo'],
  youtube_live: ['live', 'livestream', 'youtubelive'],
};
export function matchType(hint, types) {
  const word = key(hint);
  if (!word) return '';
  const named = types.filter(t => [t.label, t.key].some(x => key(x) === word || key(x) + 's' === word));
  if (named.length === 1) return named[0].id;
  const builtIn = Object.keys(TYPE_WORDS).find(k => TYPE_WORDS[k].includes(word));
  return types.find(t => t.key === builtIn)?.id || '';
}

const pad = n => String(n).padStart(2, '0');
// 2026-12-15 or 12/15/2026 (or 12/15/26). Anything else, such as 15/12/2026 or "next Friday", returns ''.
export function parseDeadline(text) {
  const value = String(text || '').trim();
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/), us = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/);
  if (!iso && !us) return '';
  const [y, m, d] = iso ? iso.slice(1).map(Number) : [Number(us[3].padStart(4, '20')), Number(us[1]), Number(us[2])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : '';
}
export function addDays(iso, days) {
  const date = new Date(iso + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// The project brief. Client, type and deadline become project fields, so their lines are dropped; a hook, links or
// thumbnail direction that came from its own column is added, so nothing in the document is lost.
// A script from its own column or JSON key keeps its own box.
function briefOf(idea) {
  const [own, context = ''] = idea.body.split('\n\nDocument context:\n');
  const strip = text => text.split('\n').filter(l => !isMetaLine(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const notes = strip(context);
  const [about, script = ''] = own.split(/(?:^|\n\n)script:\n/);
  const body = strip(about).replace(/^description\s*:\s*/i, '');
  const extra = [['Hook', [idea.hook]], ['Title options', idea.titleOptions], ['Thumbnail direction', [idea.thumbnailBrief]], ['References', idea.refs]]
    .map(([label, items]) => [label, items.filter(x => x && !body.includes(x))]).filter(([, items]) => items.length)
    .map(([label, items]) => label + ':' + (items.length > 1 ? '\n' : ' ') + items.join('\n'));
  // A lone heading above the videos is the document's name, not notes.
  return { brief: [body, ...extra, /^#[^\n]*$/.test(notes) ? '' : notes].filter(Boolean).join('\n\n'), script: script.trim() };
}

// Rows keep '' where the batch choice applies. `channelHint` marks a named client that is not a channel here: it needs a
// pick, because quietly using the batch channel could file the video under the wrong client.
export function parseVideos(text, { channels = [], types = [] }, filename = '') {
  const raw = String(text || '').trim();
  let ideas;
  // One pasted title.
  if (raw && !raw.includes('\n') && raw.length <= 200 && !/^[#{[]/.test(raw)) ideas = parseIdeaDocument('## ' + raw.replace(/^[-*•]\s+/, ''), channels, filename).ideas;
  else {
    // Copied cells without a header row would read as one long title each.
    if (!/\.csv$/i.test(filename) && raw.includes('\t') && !/^"?(?:title|idea|video|name)"?\s*\t/i.test(raw)) throw new Error('Copy the header row too, starting with a “Title” column. Description, Type, Deadline and Client columns are optional.');
    try { ideas = parseIdeaDocument(text, channels, filename).ideas; }
    // The shared parser speaks about ideas; this dialog is about videos.
    catch (err) { throw new Error(err.message.replace(/\bidea/g, 'video').replace(/\bIdea/g, 'Video')); }
  }
  const rows = ideas.map(idea => {
    const type = matchType(idea.typeHint, types), due = parseDeadline(idea.dueHint);
    const notes = [];
    if (idea.typeHint && !type) notes.push(`“${idea.typeHint.slice(0, 60)}” is not one of your content types, so this uses the type above.`);
    if (idea.dueHint && !due) notes.push(`The deadline “${idea.dueHint.slice(0, 60)}” could not be read. Pick a date, or it uses the deadline above.`);
    return { title: idea.title, ...briefOf(idea), channel: idea.brandId || '', channelHint: idea.brandId ? '' : idea.brandHint || '', type, due, notes, selected: true };
  });
  // A value every row shares moves up to the batch, so it can be changed once.
  const batch = {};
  for (const field of ['channel', 'type', 'due']) {
    const value = rows[0][field];
    if (value && rows.every(r => r[field] === value)) { batch[field] = value; rows.forEach(r => { r[field] = ''; }); }
  }
  return { rows, batch };
}

export const BATCH_PROBLEMS = ['Choose a channel.', 'Choose a content type.'];
export function videoProblem(row, batch) {
  if (!row.title.trim()) return 'Add a title.';
  if (row.title.trim().length > 300) return 'Shorten the title to 300 characters.';
  if (fullBrief(row).length > 100000) return 'Shorten the description or script.';
  if (!row.channel && row.channelHint) return `Choose a channel: “${row.channelHint.slice(0, 60)}” was not found.`;
  if (!row.channel && !batch.channel) return BATCH_PROBLEMS[0];
  if (!row.type && !batch.type) return BATCH_PROBLEMS[1];
  return '';
}

// A project has one brief, which editors read and captions are written from, so the script goes in it under its own heading.
export const fullBrief = r => [(r.brief || '').trim(), (r.script || '').trim() && 'Script:\n' + r.script.trim()].filter(Boolean).join('\n\n');

// "man_to_man-part_1.mov" -> "Man to man part 1". Names a camera gave are kept, and flagged for a real title.
const CAMERA = /^(?:img|dsc[fn]?|mvi|mov|vid|video|gopro|g[hxopl]|c|dji|clip|pxl|a\d{3})?[\s_-]*[\d\s_-]+$/i;
export function titleFromFile(name) {
  const stem = String(name || '').replace(/\.[^.]+$/, '');
  if (CAMERA.test(stem)) return stem;
  const words = (/\s/.test(stem) ? stem.replace(/_+/g, ' ') : stem.replace(/[_-]+/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 300);
  return words.charAt(0).toUpperCase() + words.slice(1);
}
// One row per dropped video file. The file goes to the project's Drive folder once the project exists.
export const rowFromClip = file => ({ ...blankVideo(), title: titleFromFile(file.name), clip: file,
  notes: CAMERA.test(file.name.replace(/\.[^.]+$/, '')) ? ['Named after the file. Give it a title people will recognise.'] : [] });

// What public.import_board_projects takes.
export const videoPayload = (rows, batch) => rows.map(r => ({ title: r.title.trim(), brief: fullBrief(r), channel: r.channel || batch.channel, type: r.type || batch.type, due: r.due || batch.due || null }));
export const titleKey = key;

// How many videos a pasted list holds, for the count under the text box. Never throws: a problem comes back as `error`.
export function countVideos(text, lists, filename = '') {
  if (!String(text || '').trim()) return { count: 0, error: '' };
  try { return { count: parseVideos(text, lists, filename).rows.length, error: '' }; }
  catch (err) { return { count: 0, error: err.message }; }
}

// For each row, the index of an earlier row with the same title, or -1. Titles are compared the way the board compares them.
export function repeatsOf(rows) {
  const first = new Map();
  return rows.map((row, i) => {
    const k = key(row.title);
    if (!k) return -1;
    if (!first.has(k)) { first.set(k, i); return -1; }
    return first.get(k);
  });
}

export const blankVideo = () => ({ title: '', brief: '', script: '', channel: '', channelHint: '', type: '', due: '', notes: [], selected: true });
