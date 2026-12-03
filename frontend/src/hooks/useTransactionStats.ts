import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { api, type TransactionStatsFilters } from '../services/api';

export function useTransactionStats(filters: TransactionStatsFilters, enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['transaction-stats', user?.id, filters],
    queryFn: ({ signal }) => api.transactionStats(filters, signal),
    enabled: Boolean(user && enabled),
    retry: false,
  });
}
