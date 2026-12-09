import { describe, it, expect } from 'vitest'
import { usesDropdown, filterOptions, optionNoun } from './optionPicker'

const opt = (label, extra = {}) => ({ id: label, label, price: 5000, stock_quantity: 5, is_available: true, ...extra })

describe('usesDropdown', () => {
  it('a few sizes stay as buttons', () => {
    expect(usesDropdown([opt('1g'), opt('3.5g'), opt('7g')])).toBe(false)
  })
  it('many options use the dropdown', () => {
    expect(usesDropdown(Array.from({ length: 7 }, (_, i) => opt(`F${i}`)))).toBe(true)
  })
  it('options with pictures use the dropdown, however few', () => {
    expect(usesDropdown([opt('Mint', { image_url: 'x.png' }), opt('Grape')])).toBe(true)
  })
})

describe('filterOptions', () => {
  const list = [opt('Mint Cream'), opt('Double Apple'), opt('Gum & Mint')]
  it('matches any part of the name, ignoring case and spaces around', () => {
    expect(filterOptions(list, '  mint ').map(o => o.label)).toEqual(['Mint Cream', 'Gum & Mint'])
  })
  it('an empty search shows everything', () => {
    expect(filterOptions(list, '')).toHaveLength(3)
  })
})

describe('optionNoun', () => {
  it('shisha options are flavours; others are options', () => {
    expect(optionNoun({ category: 'shisha' })).toBe('flavour')
    expect(optionNoun({ category: 'flower' })).toBe('option')
  })
})
