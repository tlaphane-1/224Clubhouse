import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'

// Admin → Stock actions on one product or option. Managers and the owner only:
// the RPCs and the product_variants update policy enforce it.

function refreshStock(queryClient) {
  for (const key of ['products', 'stock-log', 'product-movements', 'today-summary', 'daily-report']) {
    queryClient.invalidateQueries({ queryKey: [key] })
  }
}

/** One product's stock changes, newest first (options included, by label). */
export function useProductMoves(productId) {
  return useQuery({
    queryKey: ['product-movements', productId, 500],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('product_movements', { p_product_id: productId, p_limit: 500 })
      if (error) throw error
      return data
    },
    enabled: !!productId,
  })
}

/** Adds or removes stock with a reason; logged in the ledger. */
export function useAdjustStock() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ productId, optionId, delta, reason }) => {
      const { data, error } = await supabase.rpc('adjust_stock', {
        p_product_id: productId, p_variant_id: optionId ?? null, p_qty_delta: delta, p_reason: reason,
      })
      if (error) throw error
      return data
    },
    onSuccess: () => refreshStock(queryClient),
  })
}

/**
 * Switches options on or off (product_variants.is_available): off hides them
 * from the shop, the reports and the low-stock lists. Pass `optionId` for one;
 * without it, off means every sold-out option of the product and on means
 * every option that is off. Resolves with how many changed.
 */
export function useSwitchOptions() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ productId, optionId, on }) => {
      let query = supabase.from('product_variants').update({ is_available: on })
        .eq('product_id', productId).eq('is_available', !on)
      if (optionId) query = query.eq('id', optionId)
      else if (!on) query = query.lte('stock_quantity', 0)
      const { data, error } = await query.select('id')
      if (error) throw error
      // RLS makes a refused update look like "nothing matched".
      if (data.length === 0) throw new Error('Nothing changed. Refresh the page and try again.')
      return data.length
    },
    onSuccess: () => refreshStock(queryClient),
  })
}
