import { useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { filterOptions } from '../../utils/optionPicker'
import { formatZAR } from '../../utils/formatCurrency'

// A product's options as one closed box that opens into a searchable list with
// pictures (shisha flavours: up to ~125). The list opens in the page flow, not
// floating, so it also works inside the counter's scrolling product list.
//
//   value:    the chosen option's id, or null (shows the placeholder)
//   onChange: called with the option the person taps (sold-out ones can't be tapped)
export default function OptionDropdown({ options, value, onChange, noun = 'option', fallbackImage, showPrice = true, compact = false }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const listId = useId()
  const searchRef = useRef(null)
  const chosen = options.find(o => o.id === value) ?? null
  const shown = useMemo(() => filterOptions(options, query), [options, query])

  const toggle = () => {
    setOpen(o => !o)
    setQuery('')
    setTimeout(() => searchRef.current?.focus(), 0)
  }
  const pick = (o) => {
    onChange(o)
    setOpen(false)
    setQuery('')
  }
  const thumb = (o) => o?.image_url || fallbackImage
  const size = compact ? 'w-9 h-9' : 'w-11 h-11'

  return (
    <div className="w-full">
      <button type="button" onClick={toggle} aria-expanded={open} aria-controls={listId}
        className="focus-ring w-full min-h-11 flex items-center gap-3 px-3 py-2 rounded-xl border border-border bg-background text-left hover:border-gold">
        {chosen && thumb(chosen) && <img src={thumb(chosen)} alt="" className={`${size} rounded-lg object-contain bg-surface shrink-0`} />}
        <span className={`flex-1 text-sm ${chosen ? 'text-white' : 'text-muted'}`}>
          {chosen ? chosen.label : `Choose a ${noun} (${options.length})`}
        </span>
        <ChevronDown size={18} aria-hidden="true" className={`text-muted shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="mt-2 rounded-xl border border-border bg-surface overflow-hidden" onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }}>
          <div className="relative border-b border-border">
            <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input ref={searchRef} type="search" value={query} onChange={e => setQuery(e.target.value)}
              placeholder={`Search ${noun}s…`} aria-label={`Search ${noun}s`}
              className="w-full min-h-11 pl-9 pr-3 bg-transparent text-sm text-white placeholder:text-muted focus:outline-none" />
          </div>
          <ul id={listId} role="listbox" aria-label={`${noun}s`} className="max-h-80 overflow-y-auto divide-y divide-border">
            {shown.length === 0 && <li className="px-4 py-3 text-muted text-sm">No {noun}s match.</li>}
            {shown.map(o => {
              const soldOut = o.stock_quantity < 1
              return (
                <li key={o.id} role="option" aria-selected={o.id === value}>
                  <button type="button" disabled={soldOut} onClick={() => pick(o)}
                    className={`focus-ring w-full min-h-11 flex items-center gap-3 px-3 py-2 text-left hover:bg-background disabled:opacity-50 ${o.id === value ? 'bg-background' : ''}`}>
                    {thumb(o) && <img src={thumb(o)} alt="" loading="lazy" className={`${size} rounded-lg object-contain bg-background shrink-0`} />}
                    <span className={`flex-1 text-sm ${o.id === value ? 'text-gold' : 'text-white'}`}>{o.label}</span>
                    <span className="text-muted text-xs shrink-0">{soldOut ? 'Sold out' : showPrice ? formatZAR(o.price) : ''}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
