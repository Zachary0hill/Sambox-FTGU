// Project numbers: [CLIENT]-[TYPE][YYMM]-[SEQ], e.g. JXS-S2611-01 (Santos Studios project numbering doc).
// app.next_job_code and app.job_type_letter (supabase/migrations/20261127000100_project_number_format.sql) are the
// same rules in the database, where approved ideas get their number. Change both together.

// S = short-form, A = ad/promo, Y = YouTube long-form; any other type uses its first letter.
// type is a content_types row ({ key, label }) or null.
export function typeLetter(type) {
  const t = (((type && type.key) || '') + ' ' + ((type && type.label) || '')).toLowerCase();
  if (/(short|reel|clip|tiktok)/.test(t)) return 'S';
  if (/(^|[^a-z])(ad|ads|advert|advertisement|promo|promotion|commercial)([^a-z]|$)/.test(t)) return 'A';
  if (/(youtube|long|live|video|podcast|episode)/.test(t)) return 'Y';
  const m = t.match(/[a-z]/);
  return m ? m[0].toUpperCase() : 'X';
}

// 2611 for November 2026, in the workspace timezone (workspace_settings.timezone).
export function yymm(date, timeZone) {
  const opts = { year: '2-digit', month: '2-digit' };
  let parts;
  try { parts = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: timeZone || 'America/Chicago' }).formatToParts(date || new Date()); }
  catch { parts = new Intl.DateTimeFormat('en-US', opts).formatToParts(date || new Date()); }
  const get = (k) => (parts.find((p) => p.type === k) || {}).value || '';
  return get('year') + get('month');
}

// The client code (channels.job_prefix, else accounts.job_prefix) for the channel or sponsor named.
export function clientCode(name, channels, accounts) {
  const row = (channels || []).find((c) => c.name === name) || (accounts || []).find((a) => a.name === name);
  return (row && row.job_prefix) || 'GEN';
}

// Next number in the client + type + month series. codes are the job numbers in use. series holds the
// job_number_series rows ({ prefix, last_seq }), so a deleted project's number is never handed out again.
export function nextJob(client, type, codes, opts = {}) {
  const base = (String(client || '').toUpperCase() || 'GEN') + '-' + typeLetter(type) + yymm(opts.date, opts.timeZone) + '-';
  let n = 0;
  (opts.series || []).forEach((r) => { if (r && String(r.prefix || '').toUpperCase() === base) n = Math.max(n, Number(r.last_seq) || 0); });
  (codes || []).forEach((c) => {
    const code = String(c || '').toUpperCase();
    if (code.startsWith(base) && /^\d{1,6}$/.test(code.slice(base.length))) n = Math.max(n, Number(code.slice(base.length)));
  });
  return base + String(n + 1).padStart(2, '0');
}
