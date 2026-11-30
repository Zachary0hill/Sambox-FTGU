import { NextResponse } from 'next/server';
import { getMember, deny } from '@/lib/integrations/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendEmail } from '@/lib/email/send';
import { buildMessageEmail } from '@/lib/email/message-template';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso: string | null) => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return MONTHS[m - 1] + ' ' + d + ', ' + y; };
const money = (c: number) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Finance > Client payments: emails an invoice (or a payment reminder) to the account's billing contact through
// Resend, then records the receipt on the invoice. The invoice is read and updated on the member's own session, so
// finance permissions apply; a failed send changes no status and keeps Resend's error on the invoice.
export async function POST(request: Request) {
  const m = await getMember();
  if (!m) return deny('Sign in first.', 401);
  const perms = ((m.ctx as unknown as { perms?: [string, string][] }).perms || []).map((p) => p[0] + ':' + p[1]);
  if (m.ctx.role !== 'super_admin' && !perms.includes('finance:edit')) return deny('You cannot send invoices.');
  const body = await request.json().catch(() => ({}));
  const reminder = !!body.reminder;
  if (typeof body.previousReceipt !== 'string') return deny('Refresh the invoice before sending.', 409);
  const inv = await m.supabase.from('invoices').select('*, accounts(name, contact_email)').eq('id', String(body.id || '')).eq('workspace_id', m.ctx.workspace_id).maybeSingle();
  if (inv.error || !inv.data) return deny('Invoice not found.', 404);
  const i = inv.data;
  const acct = (i.accounts || {}) as { name?: string; contact_email?: string };
  const to = String(i.contact_email || acct.contact_email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return NextResponse.json({ sent: false, error: 'Add a billing email to the invoice or the account first.' });

  const workspace = m.ctx.workspace_name || 'SantosStudios';
  const overdue = !!i.due_date && i.due_date < new Date().toISOString().slice(0, 10);
  const tpl = buildMessageEmail({
    workspace,
    tone: reminder ? { label: overdue ? 'Payment overdue' : 'Payment reminder', bg: overdue ? '#C42B2F' : '#9A6A00' } : { label: 'Invoice', bg: '#111111' },
    subject: (reminder ? 'Reminder: invoice ' : 'Invoice ') + i.number + ' from ' + workspace,
    heading: reminder ? 'A friendly payment reminder' : 'Invoice ' + i.number,
    lead: reminder
      ? 'Invoice ' + i.number + ' for ' + money(i.amount_cents) + (i.due_date ? (overdue ? ' was due ' : ' is due ') + day(i.due_date) : '') + '. If you have already paid, thank you, and you can ignore this email.'
      : 'Here is invoice ' + i.number + ' for ' + money(i.amount_cents) + (i.due_date ? ', due ' + day(i.due_date) : '') + '.',
    cards: [{ title: acct.name || 'Invoice', rows: [
      ['Invoice', i.number], ...(i.description ? [['For', i.description] as [string, string]] : []), ['Amount', money(i.amount_cents)],
      ...(i.due_date ? [['Due', day(i.due_date)] as [string, string]] : []),
    ] }],
    cta: i.payment_url ? { label: 'Pay invoice', url: i.payment_url } : undefined,
    fine: 'Questions about this invoice? Reply to this email. ' + workspace + ' sent it from its production board.',
  });
  const admin = supabaseAdmin();
  const ids = { p_workspace: m.ctx.workspace_id, p_invoice: i.id };
  const reservation = await admin.rpc('reserve_invoice_delivery', {
    ...ids, p_previous: body.previousReceipt, p_reminder: reminder, p_updated: i.updated_at, p_actor: m.ctx.user_id,
    p_message: { to, subject: tpl.subject, html: tpl.html, text: tpl.text },
  });
  if (reservation.error) return deny(reservation.error.message, 409);
  const delivery = reservation.data;
  if (delivery.receipt) return NextResponse.json({ sent: true, id: delivery.receipt, to: delivery.message.to });
  const res = await sendEmail({ ...delivery.message, idempotencyKey: 'invoice/' + delivery.id });
  const saved = await admin.rpc('finish_invoice_delivery', {
    ...ids, p_delivery: delivery.id, p_receipt: res.sent ? res.id : null, p_error: res.sent ? null : res.error,
  });
  if (saved.error) return deny('Delivery could not be confirmed on the board. Retry this request to recover the receipt.', 503);
  return NextResponse.json(res.sent ? { sent: true, id: res.id, to: delivery.message.to } : res);
}
