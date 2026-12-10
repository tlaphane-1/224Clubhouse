import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'

/**
 * Hours worked and counter sales per person, for South African days
 * from..to (YYYY-MM-DD). Admins and E420 cashiers (can_run_shop()).
 */
export function useStaffPerformance(from, to) {
  return useQuery({
    queryKey: ['staff-performance', from, to],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('staff_performance', { p_from: from, p_to: to })
      if (error) throw error
      return data ?? []
    },
    enabled: !!from && !!to && from <= to,
    refetchInterval: 5 * 60_000,
  })
}
