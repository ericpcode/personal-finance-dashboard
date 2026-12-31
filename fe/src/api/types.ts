import type {
  AccountsResponse,
  Cash,
  CategoriesResponse,
  Holdings,
  MonthlySummary,
  NetWorth,
  NetWorthHistory,
  SpendingByCategory,
  TransactionSort,
  TransactionSummary,
  TransactionsPage,
} from './schemas.ts'

export type { TransactionSort } from './schemas.ts'

export type FlowType = 'income' | 'expense' | 'transfer'

export type TransactionFilters = {
  limit?: number
  /** Default `newest`. A cursor must come from a page of the same sort. */
  sort?: TransactionSort
  cursor?: string
  from?: string
  to?: string
  accountId?: string
  categoryId?: string
  /** Rows with no category that are not transfers. Not with categoryId. */
  uncategorized?: boolean
  flowType?: FlowType
}

/**
 * Everything the UI needs from the backend. The HTTP client and the demo
 * client both implement it, so pages never know which one they are using.
 */
export interface ApiClient {
  getAccounts(options?: {
    includeInactive?: boolean
  }): Promise<AccountsResponse>
  getCategories(): Promise<CategoriesResponse>
  getNetWorth(options?: { date?: string }): Promise<NetWorth>
  getNetWorthHistory(options?: {
    from?: string
    to?: string
  }): Promise<NetWorthHistory>
  getMonthlySummary(options?: {
    from?: string
    to?: string
  }): Promise<MonthlySummary>
  getSpendingByCategory(options?: {
    month?: string
    from?: string
    to?: string
    level?: 'top' | 'detailed'
  }): Promise<SpendingByCategory>
  getTransactions(filters?: TransactionFilters): Promise<TransactionsPage>
  /** Totals over every row the filters match; limit, sort and cursor do not apply. */
  getTransactionSummary(
    filters?: Omit<TransactionFilters, 'limit' | 'sort' | 'cursor'>,
  ): Promise<TransactionSummary>
  getHoldings(): Promise<Holdings>
  /** Today's cash accounts and card balances owed. */
  getCash(): Promise<Cash>
}
