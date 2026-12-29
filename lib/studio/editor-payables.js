// Groups the month's approved videos by editor for Finance > Videos to pay. Amounts, unit order and pay state come
// from the editor_payable_lines and editor_payable_months views; nothing is priced here. Thumbnail designers use the
// same shape: readDesignerPayables puts the designer in editor_id.
const STATE_LABEL = { unpaid: 'Unpaid', on_payout: 'On payout', paid: 'Paid', blocked: 'Needs review' };

export function payState(line) {
  if (line.pay_state === 'blocked') return line.billing_reason || STATE_LABEL.blocked;
  if (line.pay_state === 'on_payout') return line.payout_status === 'pending_approval' ? 'Payout awaiting approval' : 'Payout scheduled';
  return STATE_LABEL[line.pay_state] || line.pay_state;
}

// months: every editor_payable_months row of the workspace. month: 'YYYY-MM'. names: Map of editor id to display name.
export function payablesByEditor(lines, months, month, names = new Map()) {
  const start = month + '-01';
  const groups = new Map();
  const group = (id, fallback) => {
    const key = id || '';
    if (!groups.has(key)) groups.set(key, { editorId: id || null, name: id ? names.get(id) || fallback || 'Former editor · ' + id : 'No editor credited',
      terms: null, lines: [], units: 0, owed: 0, paid: 0, onPayout: 0, balance: 0, earlier: 0, earlierMonths: [], retainerOpen: false, blocked: 0 });
    const found = groups.get(key);
    if (fallback && id && !names.get(id) && found.name.startsWith('Former editor')) found.name = fallback;
    return found;
  };
  for (const row of months) {
    if (row.billing_month === start) {
      const g = group(row.editor_id);
      Object.assign(g, { terms: row, units: row.units, owed: row.owed_cents, paid: row.paid_cents, onPayout: row.on_payout_cents,
        balance: row.owed_cents - row.paid_cents, retainerOpen: !row.retainer_settled });
    } else if (row.billing_month < start && row.owed_cents !== row.paid_cents) {
      const g = group(row.editor_id);
      g.earlier += row.owed_cents - row.paid_cents;
      g.earlierMonths.push({ month: row.billing_month.slice(0, 7), balance: row.owed_cents - row.paid_cents });
    }
  }
  for (const line of lines) {
    const g = group(line.editor_id, line.editor_name);
    g.lines.push(line);
    if (line.pay_state === 'blocked') g.blocked++;
  }
  const list = Array.from(groups.values()).map(g => ({ ...g, unpaid: g.lines.filter(line => line.pay_state === 'unpaid'),
    earlierMonths: g.earlierMonths.sort((a, b) => a.month < b.month ? -1 : 1) }))
    .sort((a, b) => !a.editorId - !b.editorId || a.name.localeCompare(b.name));
  const sum = key => list.reduce((total, g) => total + g[key], 0);
  return { groups: list, totals: { videos: lines.length, unpaidVideos: list.reduce((total, g) => total + g.unpaid.length, 0), owed: sum('owed'), paid: sum('paid'), onPayout: sum('onPayout'),
    balance: sum('balance'), earlier: sum('earlier'), blocked: sum('blocked') } };
}

// What one payout for the chosen unpaid videos records: their overage plus the month's retainer while it is still open.
// A video already covered by a payout cannot be chosen again, so only a link-free month reaches this with retainerOpen.
export function payoutAmount(group, chosenIds) {
  const chosen = group.unpaid.filter(line => chosenIds.includes(line.id));
  if (!group.terms || !chosen.length) return { ids: [], cents: 0, retainer: 0 };
  const retainer = group.retainerOpen ? group.terms.retainer_cents : 0;
  return { ids: chosen.map(line => line.id), cents: chosen.reduce((total, line) => total + line.amount_cents, retainer), retainer };
}

export function payablesCsv(report, month, person = 'Editor') {
  const rows = [['Month', person, 'Job', 'Project', 'Approved at', 'Content type', 'Amount (USD)', 'Status', 'Pay date']];
  for (const g of report.groups) {
    for (const line of g.lines) rows.push([month, g.name, line.job_code, line.project_title, line.approved_at, line.content_type_key || '',
      line.amount_cents == null ? '' : line.amount_cents / 100, payState(line), line.pay_date || '']);
    if (g.terms) rows.push([month, g.name, '', 'Month total', '', '', g.owed / 100, 'Paid ' + g.paid / 100 + ' · Balance ' + g.balance / 100, '']);
  }
  // Project titles may be interpreted as formulas when a CSV opens in a spreadsheet.
  return rows.map(row => row.map(value => typeof value === 'string' && /^[\s]*[=+@-]/.test(value) ? "'" + value : value));
}
