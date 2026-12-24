/**
 * One-tap WhatsApp shares for staff (owner decision 2026-10-08, instead of
 * automated group alerts). Every message is SENT BY A PERSON: the link opens
 * WhatsApp with the text filled in, they pick the group/driver and tap Send.
 * That keeps the club inside WhatsApp's rules (no automation, no Business API
 * review) and puts no number at risk.
 *
 * Pure functions — exact-string testable. WhatsApp renders *bold*.
 */
import { buildWhatsAppLink } from './whatsappOrder'
import { formatZAR } from './formatCurrency'
import { lineName } from './variants'
import { labelsFor } from './orderStatus'
import { tenant, FULFILMENT } from '../tenant'
import { formatMinutes } from './staffPerformance'
import { foldSoldOut, lowEntryName } from './stockOverview'

const SITE = tenant.domain.siteUrl

/** SA numbers as WhatsApp wants them: digits, country code, no leading 0. */
export function toWhatsAppNumber(phone) {
  let d = String(phone ?? '').replace(/\D/g, '')
  if (!d) return ''
  if (d.startsWith('00')) d = d.slice(2)
  if (d.startsWith('0')) d = `27${d.slice(1)}`
  return d
}

/** Opens WhatsApp's chat picker (choose the staff group) with `text`. */
export const shareLink = (text) => buildWhatsAppLink('', text)

/** Opens a chat with `phone` with `text` filled in. */
export const chatLink = (phone, text) => buildWhatsAppLink(toWhatsAppNumber(phone), text)

function addressLine(a = {}) {
  return [a.street, a.apartment, a.city, a.postalCode].filter(Boolean).join(', ')
}

const mapsLink = (a) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addressLine(a))}`

// `mode` is the store's fulfilment ('delivery' | 'collect'); in a collect store
// the customer collects at the club, so there is no address and no driver.
const payment = (method, mode) => labelsFor(mode).payment[method] ?? method

function collectLine(order, mode = FULFILMENT) {
  if (order.payment_method === 'eft') {
    if (order.paid_at) return 'Paid by EFT — collect nothing'
    return mode === 'collect' ? 'EFT NOT paid yet — do not hand over' : 'EFT NOT paid yet — do not deliver'
  }
  return `Collect *${formatZAR(order.total)}* (${payment(order.payment_method, mode)})`
}

const itemsBlock = (items = []) => items.map(i => `• ${i.quantity}× ${lineName(i)}`).join('\n')

/** New / open order, for the staff group. */
export function orderMessage(order, mode = FULFILMENT) {
  return [
    `🛒 *Order ${order.order_number}* — ${formatZAR(order.total)} (${payment(order.payment_method, mode)})`,
    `${order.customer_name} · ${order.customer_phone ?? ''}`,
    mode === 'collect' ? '🏪 Collection at the club' : addressLine(order.shipping_address),
    '',
    itemsBlock(order.items),
    '',
    collectLine(order, mode),
    `${SITE}/admin/orders`,
  ].join('\n')
}

/** EFT proof uploaded — check the bank account before marking it paid. */
export function eftCheckMessage(order) {
  return [
    `🧾 *EFT to check* — ${order.order_number}, ${formatZAR(order.total)}`,
    `Reference should be: *${order.customer_name}*`,
    order.payment_proof_uploaded_at ? `Customer uploaded proof of payment (check ${tenant.bank.bankName} — proofs can be faked).` : 'No proof uploaded yet.',
    `${SITE}/admin/orders?filter=eft`,
  ].join('\n')
}

/** Job sheet sent straight to the assigned driver. */
export function driverJobMessage(order, driverName) {
  const first = (driverName ?? '').split(' ')[0]
  return [
    `🚚 ${first ? `Hi ${first}, ` : ''}new delivery: *${order.order_number}*`,
    '',
    `*${order.customer_name}* · ${order.customer_phone ?? ''}`,
    addressLine(order.shipping_address),
    `📍 ${mapsLink(order.shipping_address)}`,
    '',
    itemsBlock(order.items),
    '',
    collectLine(order),
    '',
    `Open your driver app to start it: ${SITE}/driver`,
  ].join('\n')
}

/** Delivery update for the staff group. */
export function deliveryUpdateMessage(order, driverName) {
  const who = driverName || 'The driver'
  return order.status === 'delivered'
    ? `✅ *${order.order_number}* delivered to ${order.customer_name}${driverName ? ` by ${driverName}` : ''}`
    : `🚚 ${who} is on the way with *${order.order_number}* for ${order.customer_name}`
}

/** Today-so-far summary for the staff group (from admin_daily_summary). */
export function dailySummaryMessage(s, mode = FULFILMENT) {
  const done = mode === 'collect' ? 'collected' : 'delivered'
  const lines = [
    `☀️ *${tenant.shortName} summary — ${s.day}*`,
    `👀 ${s.visitors} visitors · ${s.page_views} page views · ${s.new_accounts} new accounts`,
    `🛒 ${s.orders} orders · ${formatZAR(s.booked_cents)} booked · ${s.delivered} ${done} (${formatZAR(s.delivered_cents)})`,
    '',
    '*Waiting*',
    `🧾 EFT: ${s.eft_proof} proof${s.eft_proof === 1 ? '' : 's'} to check, ${s.eft_awaiting} awaiting payment`,
    `⭐ ${s.reviews_pending} review${s.reviews_pending === 1 ? '' : 's'} · 👑 ${s.memberships_pending} membership application${s.memberships_pending === 1 ? '' : 's'}`,
  ]
  if (s.low_stock?.length) {
    lines.push('', '⚠️ *Low stock*', ...s.low_stock.map(l => `• ${l.name}: ${l.left === 0 ? 'SOLD OUT' : `${l.left} left`}`))
  }
  lines.push('', `${SITE}/admin/dashboard`)
  return lines.join('\n')
}

/**
 * The daily stock & sales report as WhatsApp text (from daily_report). Empty
 * sections are left out; top items stop at 10; low stock lists sold-out and
 * <= 5 left, with a brand's many sold-out flavours counted on one line. Ends with the printable report's link.
 */
export function dailyReportMessage(r, mode = FULFILMENT) {
  const pay = labelsFor(mode).payment
  const s = r.sales
  const lines = [
    `📊 *${tenant.shortName} daily report — ${r.day}*`,
    `🧾 ${s.count} sales · ${formatZAR(s.total_cents)}`,
    `🏪 Counter ${formatZAR(s.counter_cents)} · 🌐 Online ${formatZAR(s.online_cents)}`,
  ]
  if (s.by_method?.length) {
    lines.push('', '💵 *By payment*', ...s.by_method.map(m => `• ${pay[m.method] ?? m.method}: ${m.count} · ${formatZAR(m.cents)}`))
  }
  if (r.staff?.length) {
    lines.push('', '👥 *Staff*', ...r.staff.map(p =>
      `• ${p.full_name}: ${formatMinutes(p.minutes_worked)} · ${p.sales_count} sales · ${formatZAR(p.sales_cents)}${p.open_since ? ' (not clocked out)' : ''}`))
  }
  if (s.items?.length) {
    lines.push('', '🔝 *Top items*', ...s.items.slice(0, 10).map(i => `• ${i.name}${i.option ? ` — ${i.option}` : ''} × ${i.qty}`))
  }
  if (r.stock === null || r.stock === undefined) {
    lines.push('', `📦 Stock history starts ${r.ledger_from}`)
  } else {
    const low = foldSoldOut(r.stock.filter(i => i.low).map(i => ({ name: i.name, option: i.option, left: Number(i.closing) })))
    if (low.length) {
      lines.push('', '⚠️ *Low stock*', ...low.map(i =>
        `• ${lowEntryName(i)}${i.soldOutCount ? ' SOLD OUT' : i.left <= 0 ? ': SOLD OUT' : `: ${i.left} left`}`))
    }
  }
  lines.push('', `${SITE}/admin/report/${r.day}`)
  return lines.join('\n')
}
