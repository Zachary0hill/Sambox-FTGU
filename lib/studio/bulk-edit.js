// Projects table selection: works out what setting one status, editor or edit deadline on the checked projects would
// do, so the bar can say it before anything is saved. public.bulk_edit_projects makes the same change.
import { dateOfIso, labelOf } from './model';

export const BULK_EDIT_LIMIT = 100;
const plural = (n) => n + (n === 1 ? ' project' : ' projects');
const dayLabel = (iso) => labelOf(iso) + ', ' + dateOfIso(iso).getFullYear();
const unapproved = (r) => (r.sponsorships || []).some((x) => x.approval !== 'Approved');

// edit: { field: 'status' | 'editor' | 'edit_due', value: id, day or '', label }. opts.needsApproval: the workspace
// blocks Scheduled and Live until sponsors approve.
export function planBulkEdit(rows, edit, opts = {}) {
  const { field, value, label } = edit;
  const now = (r) => (field === 'status' ? r.statusId : field === 'editor' ? r.editorId : r.iso && r.iso.editDue) || '';
  const differ = rows.filter((r) => now(r) !== value);
  const gated = field === 'status' && opts.needsApproval && ['Scheduled', 'Live'].includes(label);
  const blocked = gated ? differ.filter(unapproved) : [];
  const go = differ.filter((r) => !blocked.includes(r));
  const same = rows.length - differ.length;
  const n = plural(go.length);
  const notes = [];
  if (same) notes.push(same + ' already ' + (same === 1 ? 'matches.' : 'match.'));
  if (blocked.length) notes.push('Skips ' + blocked.length + ' waiting on sponsor approval' + (blocked.length <= 2 ? ' (' + blocked.map((r) => r.title).join(', ') + ')' : '') + '.');
  let question, action, done;
  if (field === 'status') {
    question = 'Move ' + n + ' to ' + label + '?'; action = 'Move ' + go.length; done = n + ' moved to ' + label + '.';
    notes.push('Automations for this status run on each project.');
  } else if (field === 'editor') {
    const others = go.filter((r) => r.editorId).length;
    const approved = go.filter((r) => r.editorId && r.editStatus === 'Approved').length;
    if (value) {
      question = 'Assign ' + label + ' to ' + n + '?'; action = 'Assign ' + go.length; done = label + ' assigned to ' + n + '.';
      if (others) notes.push('Replaces the current editor on ' + others + '.');
    } else { question = 'Remove the editor from ' + n + '?'; action = 'Remove'; done = 'Editor removed from ' + n + '.'; }
    if (approved) notes.push(approved + (approved === 1 ? ' is' : ' are') + ' already approved, so check the credit in Videos to pay.');
  } else {
    const replaced = go.filter((r) => now(r)).length;
    if (value) {
      question = 'Set the edit deadline to ' + dayLabel(value) + ' on ' + n + '?'; action = 'Set deadline'; done = 'Edit deadline set to ' + dayLabel(value) + ' on ' + n + '.';
      if (replaced) notes.push('Replaces a different deadline on ' + replaced + '.');
    } else { question = 'Clear the edit deadline on ' + n + '?'; action = 'Clear'; done = 'Edit deadline cleared on ' + n + '.'; }
  }
  // Nothing to do, or too much for one go: say why instead of asking.
  const refuse = !go.length ? (blocked.length ? 'Nothing moved. ' + (blocked.length === 1 ? 'The project is' : 'These projects are') + ' waiting on sponsor approval.' : 'Nothing to change. ' + (rows.length === 1 ? 'The project already matches.' : 'These projects already match.'))
    : go.length > BULK_EDIT_LIMIT ? 'Change up to ' + BULK_EDIT_LIMIT + ' projects at a time.' : '';
  return { go, question, note: notes.join(' '), action, done, refuse };
}

// What the board shows straight away, before the saved rows load.
export function bulkEditPatch(r, edit, stage) {
  if (edit.field === 'status') return { status: edit.label, statusId: edit.value, ...(stage ? { g: stage } : null) };
  if (edit.field === 'editor') return { editor: edit.short || '', editorId: edit.value || null,
    editStatus: edit.value ? r.editStatus || 'Assigned' : r.editStatus === 'Assigned' ? '' : r.editStatus };
  return { editDue: edit.value ? labelOf(edit.value) : '', iso: { ...r.iso, editDue: edit.value || null } };
}
