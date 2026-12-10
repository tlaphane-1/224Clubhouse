import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'

/** The day's sales, staff and stock (daily_report RPC). `day` is YYYY-MM-DD (SAST). */
export function useDailyReport(day) {
  return useQuery({
    queryKey: ['daily-report', day],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('daily_report', { p_day: day })
      if (error) throw error
      return data
    },
    enabled: !!day,
  })
}
