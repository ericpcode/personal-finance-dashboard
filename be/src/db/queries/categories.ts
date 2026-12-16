import { sql } from 'drizzle-orm'
import { type Db, rows } from './run.js'

type CategoryRow = {
  id: string
  name: string
  /** Null for a top-level category. */
  parent_id: string | null
}

export type CategoryItem = CategoryRow

/**
 * Every category, for building a filter list. Names and ids only: no counts,
 * amounts, or rule patterns. Ordered as a tree flattened: each top-level
 * category (by name, ignoring case) followed by its children (by name), so a
 * parent always comes before its children.
 */
export async function listCategories(db: Db): Promise<CategoryItem[]> {
  return rows<CategoryRow>(
    db,
    sql`
      select c.id, c.name, c.parent_id
      from categories c
      left join categories p on p.id = c.parent_id
      order by lower(coalesce(p.name, c.name)),
               coalesce(p.id, c.id),
               (c.parent_id is not null),
               lower(c.name),
               c.id`,
  )
}
