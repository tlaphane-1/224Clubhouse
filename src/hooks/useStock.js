import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'

// Stock-take (migration 20261125130000). Changes go through counter_set_stock
// (staff on shift); the log is readable by admins (all) and staff (own).

export function useSetStock() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ productId, variantId, counted, reason, note, expectedOld }) => {
      const { data, error } = await supabase.rpc('counter_set_stock', {
        p_product_id: productId,
        p_variant_id: variantId ?? null,
        p_counted: counted,
        p_reason: reason,
        p_note: note || null,
        // A count is refused if a sale changed the stock since it was shown.
        p_expected_old: expectedOld ?? null,
      })
      if (error) throw error
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] })
      queryClient.invalidateQueries({ queryKey: ['stock-log'] })
      queryClient.invalidateQueries({ queryKey: ['today-summary'] })
    },
  })
}

/** Admin: the latest stock changes from the ledger (every sale, cancel, count and adjustment). */
export function useStockLog(limit = 100) {
  return useQuery({
    queryKey: ['stock-log', limit],
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('stock_movements')
        .select('id, product_id, variant_id, qty_delta, qty_after, type, reason, created_by, created_at')
        .order('created_at', { ascending: false })
        .limit(limit)
      if (error) throw error
      // Names in follow-up queries rather than embeds (see rlsEmbedAudit).
      const productIds = [...new Set(rows.map(r => r.product_id))]
      const variantIds = [...new Set(rows.map(r => r.variant_id).filter(Boolean))]
      const userIds = [...new Set(rows.map(r => r.created_by).filter(Boolean))]
      const [products, variants, staff] = await Promise.all([
        productIds.length ? supabase.from('products').select('id, name').in('id', productIds) : { data: [] },
        variantIds.length ? supabase.from('product_variants').select('id, label').in('id', variantIds) : { data: [] },
        userIds.length ? supabase.from('staff_members').select('user_id, full_name').in('user_id', userIds) : { data: [] },
      ])
      const name = Object.fromEntries((products.data ?? []).map(p => [p.id, p.name]))
      const label = Object.fromEntries((variants.data ?? []).map(v => [v.id, v.label]))
      const who = Object.fromEntries((staff.data ?? []).map(s => [s.user_id, s.full_name]))
      return rows.map(r => ({
        ...r,
        product_name: name[r.product_id] ?? 'Deleted product',
        variant_label: r.variant_id ? label[r.variant_id] ?? null : null,
        who: r.created_by ? (who[r.created_by] ?? 'Admin') : 'Customer',
      }))
    },
  })
}
