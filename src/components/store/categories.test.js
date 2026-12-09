import { describe, it, expect } from 'vitest'
import { visibleCategories } from './categories'

describe('visibleCategories', () => {
  it('a shop with no shisha products does not show the Shisha tab', () => {
    const values = visibleCategories([{ category: 'flower' }]).map(c => c.value)
    expect(values).toEqual(['flower', 'edibles', 'joints', 'accessories', 'merchandise'])
  })
  it('a shop selling shisha shows it', () => {
    expect(visibleCategories([{ category: 'shisha' }]).map(c => c.value)).toContain('shisha')
  })
  it('while products are loading, only the standard tabs show', () => {
    expect(visibleCategories(undefined).map(c => c.value)).not.toContain('shisha')
  })
})
