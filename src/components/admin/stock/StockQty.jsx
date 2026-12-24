import { isLow } from '../../../utils/stockOverview'

/** "Sold out", "3 left" or the plain number, in the stock colours. */
export default function StockQty({ qty }) {
  const tone = qty <= 0 ? 'text-red-400' : isLow(qty) ? 'text-yellow-400' : 'text-white'
  return (
    <span className={`shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums ${tone}`}>
      {qty <= 0 ? 'Sold out' : isLow(qty) ? `${qty} left` : qty}
    </span>
  )
}
