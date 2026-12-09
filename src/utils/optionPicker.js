// When a product's options get a searchable dropdown instead of a row of
// buttons: many options (shisha flavours) or options with their own pictures.
const MAX_BUTTONS = 6

export function usesDropdown(options = []) {
  return options.length > MAX_BUTTONS || options.some(o => o.image_url)
}

export function filterOptions(options = [], query = '') {
  const q = query.trim().toLowerCase()
  return q ? options.filter(o => o.label.toLowerCase().includes(q)) : options
}

/** What one option is called on screen. */
export function optionNoun(product) {
  return product?.category === 'shisha' ? 'flavour' : 'option'
}
