import { describe, it, expect } from 'vitest'
import {
  toWhatsAppNumber, shareLink, chatLink, orderMessage, eftCheckMessage,
  driverJobMessage, deliveryUpdateMessage, dailySummaryMessage, dailyReportMessage,
} from './staffWhatsApp'
import { formatZAR } from './formatCurrency'
import { tenant } from '../tenant'

const order = {
  order_number: '224-ABC123',
  total: 18000,
  payment_method: 'cash_on_delivery',
  customer_name: 'Thabo Mokoena',
  customer_phone: '082 123 4567',
  shipping_address: { street: '12 Main Rd', city: 'Boksburg', postalCode: '1459' },
  items: [{ name: 'OG Kush', variant_label: '3.5g', quantity: 2 }],
  status: 'confirmed',
}

describe('toWhatsAppNumber', () => {
  it('turns SA local numbers into international digits', () => {
    expect(toWhatsAppNumber('082 123 4567')).toBe('27821234567')
    expect(toWhatsAppNumber('+27 82 123 4567')).toBe('27821234567')
    expect(toWhatsAppNumber('0027821234567')).toBe('27821234567')
    expect(toWhatsAppNumber('')).toBe('')
  })
})

describe('links', () => {
  it('share opens the chat picker; chat targets the number', () => {
    expect(shareLink('hi')).toBe('https://wa.me/?text=hi')
    expect(chatLink('082 123 4567', 'hi there')).toBe('https://wa.me/27821234567?text=hi%20there')
  })
})

describe('messages', () => {
  it('order message has items, cash to collect and the admin link', () => {
    const m = orderMessage(order)
    expect(m).toContain('*Order 224-ABC123*')
    expect(m).toContain('• 2× OG Kush — 3.5g')
    expect(m).toContain('Collect *R')
    expect(m).toContain('/admin/orders')
  })

  it('EFT states are explicit for drivers', () => {
    const unpaid = { ...order, payment_method: 'eft', paid_at: null }
    expect(driverJobMessage(unpaid, 'Sipho Dube')).toContain('EFT NOT paid yet')
    expect(driverJobMessage({ ...unpaid, paid_at: '2026-10-08' }, 'Sipho')).toContain('collect nothing')
  })

  it('driver job sheet greets the driver and links maps + the portal', () => {
    const m = driverJobMessage(order, 'Sipho Dube')
    expect(m.startsWith('🚚 Hi Sipho, new delivery: *224-ABC123*')).toBe(true)
    expect(m).toContain('https://www.google.com/maps/dir/?api=1&destination=12%20Main%20Rd%2C%20Boksburg%2C%201459')
    expect(m).toContain('/driver')
  })

  it('EFT check names the expected reference', () => {
    expect(eftCheckMessage({ ...order, payment_method: 'eft' })).toContain('Reference should be: *Thabo Mokoena*')
  })

  it('delivery update', () => {
    expect(deliveryUpdateMessage({ ...order, status: 'delivered' }, 'Sipho')).toBe('✅ *224-ABC123* delivered to Thabo Mokoena by Sipho')
  })

  it('daily summary includes low stock only when there is some', () => {
    const base = { day: '2026-10-08', visitors: 3, page_views: 9, new_accounts: 1, orders: 2, booked_cents: 20000, delivered: 1, delivered_cents: 6000, eft_proof: 0, eft_awaiting: 1, reviews_pending: 0, memberships_pending: 2, low_stock: [] }
    expect(dailySummaryMessage(base)).not.toContain('Low stock')
    expect(dailySummaryMessage({ ...base, low_stock: [{ name: 'Gelato', left: 0 }] })).toContain('• Gelato: SOLD OUT')
  })
})

describe('messages in a collect store', () => {
  it('order message says collection, shows no address and never mentions delivery', () => {
    const m = orderMessage(order, 'collect')
    expect(m).toContain('*Order 224-ABC123*')
    expect(m).toContain('Collection at the club')
    expect(m).not.toContain('12 Main Rd')
    expect(m).not.toMatch(/deliver/i)
    expect(m).toContain('Cash on Collection')
  })

  it('unpaid EFT tells staff not to hand the order over', () => {
    const m = orderMessage({ ...order, payment_method: 'eft', paid_at: null }, 'collect')
    expect(m).toContain('EFT NOT paid yet — do not hand over')
    expect(m).not.toMatch(/deliver/i)
  })

  it('daily summary counts collected orders', () => {
    const base = { day: '2026-10-08', visitors: 3, page_views: 9, new_accounts: 1, orders: 2, booked_cents: 20000, delivered: 1, delivered_cents: 6000, eft_proof: 0, eft_awaiting: 1, reviews_pending: 0, memberships_pending: 2, low_stock: [] }
    const m = dailySummaryMessage(base, 'collect')
    expect(m).toContain('1 collected')
    expect(m).not.toMatch(/deliver/i)
  })
})

describe('daily report message', () => {
  const report = {
    day: '2026-12-10',
    ledger_from: '2026-12-09',
    sales: {
      count: 4, total_cents: 63000, counter_cents: 45000, online_cents: 18000,
      by_method: [{ method: 'cash_on_delivery', count: 3, cents: 45000 }, { method: 'eft', count: 1, cents: 18000 }],
      items: Array.from({ length: 12 }, (_, i) => ({ name: `Item ${i + 1}`, option: i === 0 ? '3.5g' : null, qty: 12 - i, cents: 1000 })),
    },
    staff: [
      { user_id: 'a', full_name: 'Lerato', minutes_worked: 485, sales_count: 3, sales_cents: 45000, open_since: null },
      { user_id: 'b', full_name: 'Owner', minutes_worked: 0, sales_count: 0, sales_cents: 0, open_since: '2026-12-10T06:00:00Z' },
    ],
    stock: [
      { name: 'Gelato', option: '1g', closing: 0, low: true },
      { name: 'Runtz', option: null, closing: 4, low: true },
      { name: 'Haze', option: null, closing: 30, low: false },
    ],
  }

  it('is the exact WhatsApp text: totals, payment split, staff, top 10 items, low stock, link', () => {
    expect(dailyReportMessage(report, 'collect')).toBe([
      `📊 *${tenant.shortName} daily report — 2026-12-10*`,
      `🧾 4 sales · ${formatZAR(63000)}`,
      `🏪 Counter ${formatZAR(45000)} · 🌐 Online ${formatZAR(18000)}`,
      '',
      '💵 *By payment*',
      `• Cash on Collection: 3 · ${formatZAR(45000)}`,
      `• EFT (Bank Transfer): 1 · ${formatZAR(18000)}`,
      '',
      '👥 *Staff*',
      `• Lerato: 8h 05m · 3 sales · ${formatZAR(45000)}`,
      `• Owner: 0h 00m · 0 sales · ${formatZAR(0)} (not clocked out)`,
      '',
      '🔝 *Top items*',
      '• Item 1 — 3.5g × 12',
      ...Array.from({ length: 9 }, (_, i) => `• Item ${i + 2} × ${11 - i}`),
      '',
      '⚠️ *Low stock*',
      '• Gelato — 1g: SOLD OUT',
      '• Runtz: 4 left',
      '',
      `${tenant.domain.siteUrl}/admin/report/2026-12-10`,
    ].join('\n'))
  })

  it('counts a brand\'s sold-out flavours on one line', () => {
    const flavour = (option, closing) => ({ name: 'Amaren Shisha', option, closing, low: true })
    const m = dailyReportMessage({ ...report, stock: [...['a', 'b', 'c', 'd'].map(o => flavour(o, 0)), flavour('Mint', 2)] }, 'collect')
    expect(m).toContain('• Amaren Shisha: 4 flavours SOLD OUT\n• Amaren Shisha — Mint: 2 left')
  })

  it('leaves out empty sections and says when stock history has not started', () => {
    const m = dailyReportMessage({
      ...report, day: '2026-12-01', stock: null,
      sales: { count: 0, total_cents: 0, counter_cents: 0, online_cents: 0, by_method: [], items: [] }, staff: [],
    }, 'collect')
    expect(m).not.toContain('*By payment*')
    expect(m).not.toContain('*Staff*')
    expect(m).not.toContain('*Top items*')
    expect(m).not.toContain('*Low stock*')
    expect(m).toContain('📦 Stock history starts 2026-12-09')
  })
})
