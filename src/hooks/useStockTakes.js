import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/useAuth'

// Stock-take sessions (migration 20261209100000). Counting is staff work;
// finalising, cancelling and seeing expected quantities are for managers.

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data
}

export function useIsManager() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['is-manager', user?.id],
    queryFn: () => rpc('is_manager', {}),
    enabled: !!user,
    staleTime: 5 * 60 * 1000,
  })
}

export function useStockTakes() {
  return useQuery({
    queryKey: ['stock-takes'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('stock_takes')
        .select('id, name, status, scope, started_at, finalised_at, summary')
        .order('started_at', { ascending: false })
        .limit(30)
      if (error) throw error
      return data
    },
  })
}

/** The review rows for a session. Polled (not Realtime: count rows carry
 *  expected quantities staff must not see), so other phones' scans show within ~8 s. */
export function useStockTakeReview(stockTakeId) {
  return useQuery({
    queryKey: ['stock-take-review', stockTakeId],
    queryFn: () => rpc('stock_take_review', { p_stock_take_id: stockTakeId }),
    enabled: !!stockTakeId,
    refetchInterval: 8_000,
    // Always fresh when a screen opens: another phone may have scanned seconds ago.
    staleTime: 0,
  })
}

function useInvalidating(fn, keys) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => keys.forEach(k => queryClient.invalidateQueries({ queryKey: k })),
  })
}

export const useStartStockTake = () => useInvalidating(
  ({ name, categories }) => rpc('stock_take_start', { p_name: name, p_scope: categories?.length ? { categories } : null }),
  [['stock-takes']])

export const useScan = () => useInvalidating(
  ({ stockTakeId, barcode, qty = 1 }) => rpc('stock_take_scan', { p_stock_take_id: stockTakeId, p_barcode: barcode, p_qty: qty }),
  [['stock-take-review']])

export const useAddCount = () => useInvalidating(
  ({ stockTakeId, productId, variantId, delta }) => rpc('stock_take_add', {
    p_stock_take_id: stockTakeId, p_product_id: productId, p_variant_id: variantId ?? null, p_delta: delta,
  }),
  [['stock-take-review']])

export const useSetCount = () => useInvalidating(
  ({ stockTakeId, productId, variantId, qty }) => rpc('stock_take_set_count', {
    p_stock_take_id: stockTakeId, p_product_id: productId, p_variant_id: variantId ?? null, p_qty: qty,
  }),
  [['stock-take-review']])

export const useLinkBarcode = () => useInvalidating(
  ({ productId, variantId, barcode }) => rpc('link_barcode', { p_product_id: productId, p_variant_id: variantId ?? null, p_barcode: barcode }),
  [['products']])

export const useFinaliseStockTake = () => useInvalidating(
  ({ stockTakeId, uncountedAsZero }) => rpc('stock_take_finalise', { p_stock_take_id: stockTakeId, p_uncounted_as_zero: uncountedAsZero }),
  [['stock-takes'], ['stock-take-review'], ['products'], ['today-summary']])

export const useCancelStockTake = () => useInvalidating(
  (stockTakeId) => rpc('stock_take_cancel', { p_stock_take_id: stockTakeId }),
  [['stock-takes']])
