import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { APPEARANCE_RESTORED } from '../constants/appearance';
import { useAuth } from '../contexts/AuthContext';
import { ApiError, authenticatedRequest } from '../services/api';

export type BudgetConfig = { monthlyLimit: number; dailyLimit: number; categoryLimits: Record<string, number> };
export type SavingsJarState = {
  goalName: string; targetAmount: number; savedAmount: number;
  history: Array<{ id: string; amount: number; date: string; note?: string }>;
};
type Tools = { budget: BudgetConfig; savings: SavingsJarState; challenge30: number[] };
type ToolKey = keyof Tools;
type ToolResult<T> = { userId: string; revision: number; value: T | null };
const defaults: Tools = {
  budget: {
    monthlyLimit: 5_000_000, dailyLimit: 200_000,
    categoryLimits: { food: 2_000_000, shopping: 1_000_000, beauty: 750_000, household: 600_000, transport: 500_000, bills: 1_000_000, entertainment: 500_000 },
  },
  savings: { goalName: 'Mục tiêu tự do tài chính', targetAmount: 10_000_000, savedAmount: 0, history: [] },
  challenge30: [],
};
const legacyKeys: Record<ToolKey, string> = {
  budget: 'capmoney_budget_v1', savings: 'capmoney_savings_jar_v1', challenge30: 'capmoney_challenge30_v1',
};

function readLegacy(tool: ToolKey) {
  try {
    const raw = localStorage.getItem(legacyKeys[tool]);
    if (!raw) return undefined;
    const value = JSON.parse(raw);
    if (tool === 'challenge30') return Array.isArray(value)
      ? [...new Set(value.filter((day): day is number => Number.isInteger(day) && day >= 1 && day <= 30))]
      : undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    if (tool === 'budget') return { ...defaults.budget, ...value, categoryLimits: { ...defaults.budget.categoryLimits, ...value.categoryLimits } };
    return { ...defaults.savings, ...value };
  } catch {
    return undefined;
  }
}

export function useAccountTool<K extends ToolKey>(tool: K) {
  const { user } = useAuth();
  const userId = user?.id;
  const client = useQueryClient();
  const key = ['account-tool', userId, tool];
  const path = '/tools/' + tool;
  const verify = (result: ToolResult<Tools[K]>) => {
    if (result.userId !== userId) throw new ApiError(409, 'ACCOUNT_CHANGED', 'Tài khoản hiện tại đã thay đổi.');
    return result;
  };
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => verify(await authenticatedRequest<ToolResult<Tools[K]>>(path, { signal })),
    enabled: Boolean(userId),
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: async ({ value, revision }: { value: Tools[K]; revision: number }) =>
      verify(await authenticatedRequest<ToolResult<Tools[K]>>(path, {
        method: 'PUT', body: JSON.stringify({ value, revision, expectedUserId: userId }),
      })),
    onSuccess: result => client.setQueryData(key, result),
    onError: error => {
      if (error instanceof ApiError && error.code === 'ACCOUNT_TOOL_CONFLICT') void client.invalidateQueries({ queryKey: key });
    },
  });

  useEffect(() => {
    const reload = () => { void client.invalidateQueries({ queryKey: ['account-tool', userId] }); };
    window.addEventListener(APPEARANCE_RESTORED, reload);
    return () => window.removeEventListener(APPEARANCE_RESTORED, reload);
  }, [client, userId]);

  const save = async (value: Tools[K], revision = query.data?.revision) => {
    if (revision === undefined || !userId) throw new Error('Chưa tải được dữ liệu tài khoản. Hãy thử lại.');
    return mutation.mutateAsync({ value, revision });
  };
  const hasLegacy = query.data?.value === null && readLegacy(tool) !== undefined;
  const importLegacy = async () => {
    const value = readLegacy(tool);
    if (value === undefined || query.data?.value !== null) return;
    await save(value as Tools[K]);
    try { localStorage.removeItem(legacyKeys[tool]); } catch { /* The server already saved the copy. */ }
  };

  return {
    value: query.data?.value ?? defaults[tool], revision: query.data?.revision, loading: query.isLoading,
    ready: query.isSuccess, saving: mutation.isPending, error: query.isError ? 'Không tải được dữ liệu tài khoản.' : '',
    hasLegacy, importLegacy, save,
  };
}
