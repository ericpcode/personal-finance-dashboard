/**
 * Apply classification (finance/classify.ts) to the database: create
 * categories for Plaid's personal finance categories, then write each
 * transaction whose flow type, transfer pair, or category should change.
 * All writes happen in one DB transaction. Nothing here logs.
 */
import { randomUUID } from 'node:crypto'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { categories, categoryRules, transactions } from '../db/schema.js'
import {
  classifyTransactions,
  plaidCategoriesNeeded,
  plaidCategoryKey,
  type ClassifyCounts,
} from '../finance/classify.js'

export interface ClassifySummary extends ClassifyCounts {
  /** Category rows created (or, in a dry run, that would be). */
  categoriesCreated: number
}

export interface ClassifyOptions {
  db: Database
  /** Compute and count, write nothing. */
  dryRun: boolean
  /** Limit to these accounts (tests use this to stay isolated). */
  accountIds?: string[]
  /** Pair id generator, for tests. */
  newPairId?: () => string
}

const BATCH_SIZE = 500

/** Map of plaidCategoryKey -> categories.id for Plaid names that exist. */
async function loadPlaidCategoryIds(
  db: Pick<Database, 'select'>,
  primaries: string[],
): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  if (primaries.length === 0) return ids
  const tops = await db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(
      and(isNull(categories.parentId), inArray(categories.name, primaries)),
    )
  for (const t of tops) ids.set(plaidCategoryKey(t.name, null), t.id)
  const topIds = tops.map((t) => t.id)
  if (topIds.length === 0) return ids
  const children = await db
    .select({
      id: categories.id,
      name: categories.name,
      parentId: categories.parentId,
    })
    .from(categories)
    .where(inArray(categories.parentId, topIds))
  const topName = new Map(tops.map((t) => [t.id, t.name]))
  for (const c of children) {
    const parent = c.parentId ? topName.get(c.parentId) : undefined
    if (parent) ids.set(plaidCategoryKey(parent, c.name), c.id)
  }
  return ids
}

export async function runClassification(
  options: ClassifyOptions,
): Promise<ClassifySummary> {
  const { db, dryRun, accountIds } = options
  if (accountIds && accountIds.length === 0) {
    throw new Error('accountIds must not be empty')
  }

  const rows = await db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      date: transactions.date,
      amount: transactions.amount,
      description: transactions.description,
      merchant: transactions.merchant,
      plaidCategory: transactions.plaidCategory,
      pending: transactions.pending,
      flowType: transactions.flowType,
      transferPairId: transactions.transferPairId,
      categoryId: transactions.categoryId,
      categorySource: transactions.categorySource,
    })
    .from(transactions)
    .where(accountIds ? inArray(transactions.accountId, accountIds) : undefined)

  const rules = await db
    .select()
    .from(categoryRules)
    .where(eq(categoryRules.isActive, true))

  // Categories: each Plaid primary at the top level, each detailed under it.
  const needed = plaidCategoriesNeeded(rows)
  const primaries = [...new Set(needed.map((n) => n.primary))]
  let ids = await loadPlaidCategoryIds(db, primaries)
  const missing = needed.filter(
    (n) => !ids.has(plaidCategoryKey(n.primary, n.detailed)),
  )
  const categoriesCreated = missing.length
  if (missing.length > 0) {
    if (dryRun) {
      // Placeholders, so the counts reflect what a real run would do.
      for (const n of missing) {
        ids.set(plaidCategoryKey(n.primary, n.detailed), `dry-run:${n.primary}`)
      }
    } else {
      await db.transaction(async (tx) => {
        const tops = missing.filter((n) => n.detailed === null)
        if (tops.length > 0) {
          await tx
            .insert(categories)
            .values(tops.map((n) => ({ name: n.primary })))
            .onConflictDoNothing()
        }
        const topIds = await loadPlaidCategoryIds(tx, primaries)
        const children = missing.filter((n) => n.detailed !== null)
        if (children.length > 0) {
          await tx
            .insert(categories)
            .values(
              children.map((n) => {
                const parentId = topIds.get(plaidCategoryKey(n.primary, null))
                if (!parentId) throw new Error('parent category missing')
                return { name: n.detailed as string, parentId }
              }),
            )
            .onConflictDoNothing()
        }
      })
      ids = await loadPlaidCategoryIds(db, primaries)
    }
  }

  const { updates, counts } = classifyTransactions({
    transactions: rows,
    rules,
    plaidCategoryId: (primary, detailed) =>
      ids.get(plaidCategoryKey(primary, detailed)) ??
      // No detailed category row: fall back to the primary.
      ids.get(plaidCategoryKey(primary, null)),
    newPairId: options.newPairId ?? randomUUID,
  })

  if (!dryRun && updates.length > 0) {
    await db.transaction(async (tx) => {
      for (let i = 0; i < updates.length; i += BATCH_SIZE) {
        for (const u of updates.slice(i, i + BATCH_SIZE)) {
          await tx
            .update(transactions)
            .set({
              flowType: u.flowType,
              transferPairId: u.transferPairId,
              categoryId: u.categoryId,
              categorySource: u.categorySource,
              updatedAt: new Date(),
            })
            .where(eq(transactions.id, u.id))
        }
      }
    })
  }

  return { ...counts, categoriesCreated }
}

/** Output lines for a summary: counts only. */
export function formatClassifySummary(
  s: ClassifySummary,
  dryRun: boolean,
): string[] {
  const would = dryRun ? 'would be ' : ''
  return [
    `${dryRun ? 'Dry run, nothing written. ' : ''}Transfers: ${s.pairsCreated} pairs ${would}created, ${s.ambiguous} ambiguous legs left unmatched, ${s.healed} legs healed from broken pairs`,
    `Categories: ${s.categoriesCreated} category rows ${would}created, ${s.categorizedFromPlaid} transactions ${would}categorized from Plaid, ${s.categorizedByRule} ${would}categorized by rule, ${s.invalidRules} invalid rules skipped`,
    `Total: ${s.updated} transactions ${dryRun ? 'would be updated' : 'updated'}`,
  ]
}
