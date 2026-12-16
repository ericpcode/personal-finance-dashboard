import type { ApiClient } from './types.ts'

/**
 * The demo client, with its fake data loaded on first use as a separate
 * chunk so it stays out of the main bundle. Loading it fetches a static file
 * from this app's own origin; it never calls the API.
 */
export function createLazyDemoClient(): ApiClient {
  let loaded: Promise<ApiClient> | undefined
  const load = () =>
    (loaded ??= import('@/demo/data.ts').then((m) => m.createDemoClient()))
  return {
    getAccounts: async (o) => (await load()).getAccounts(o),
    getCategories: async () => (await load()).getCategories(),
    getNetWorth: async (o) => (await load()).getNetWorth(o),
    getNetWorthHistory: async (o) => (await load()).getNetWorthHistory(o),
    getMonthlySummary: async (o) => (await load()).getMonthlySummary(o),
    getSpendingByCategory: async (o) => (await load()).getSpendingByCategory(o),
    getTransactions: async (f) => (await load()).getTransactions(f),
    getHoldings: async () => (await load()).getHoldings(),
  }
}
