import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { eq, inArray, like } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  loadPlaidTokens,
  resolveTokensDir,
} from '../scripts/plaidTokenLoader.js'
import type { Database } from '../src/db/client.js'
import { institutions, plaidItems } from '../src/db/schema.js'
import { createTokenCrypto } from '../src/security/tokenCrypto.js'
import { setupTestDb } from './testDb.js'

// Obviously fake key and values. Never real tokens.
const FAKE_KEY = Buffer.from('fake-test-key-do-not-use-0000000', 'utf8')
const fakeCrypto = createTokenCrypto(FAKE_KEY)

// Unique per run so reruns against a long-lived test database don't collide.
const runId = crypto.randomUUID().slice(0, 8)
const labelPrefix = `Acme Fake Bank ${runId}`
const itemPrefix = `fake-item-${runId}`

let db: Database
let close: () => Promise<void>
let dir: string
let output: string[]
const payloads: string[] = []

function fakeFile(n: string) {
  return {
    label: `${labelPrefix} ${n}`,
    item_id: `${itemPrefix}-${n}`,
    access_token: `access-fake-${runId}-${n}`,
    saved: '2026-01-01T00:00:00Z',
  }
}

async function writeJson(name: string, value: unknown) {
  await writeFile(path.join(dir, name), JSON.stringify(value), 'utf8')
}

function run(dryRun = false) {
  return loadPlaidTokens({
    dir,
    db,
    dryRun,
    encrypt: (plaintext, aad) => {
      const payload = fakeCrypto.encryptToken(plaintext, aad)
      payloads.push(payload)
      return payload
    },
    log: (line) => output.push(line),
  })
}

async function itemsFor(n: string) {
  return db
    .select()
    .from(plaidItems)
    .where(eq(plaidItems.plaidItemId, `${itemPrefix}-${n}`))
}

/** Every fake secret this run could have produced. */
function sensitiveValues(): string[] {
  const values = ['1', '2', '3', '4'].flatMap((n) => {
    const f = fakeFile(n)
    return [f.item_id, f.access_token]
  })
  return [...values, ...payloads, FAKE_KEY.toString('base64')]
}

function expectNoSecretsIn(lines: string[]) {
  const text = lines.join('\n')
  for (const value of sensitiveValues()) expect(text).not.toContain(value)
  expect(text).not.toContain(itemPrefix)
  expect(text).not.toContain('access-fake')
  expect(text).not.toMatch(/v1:/)
}

beforeAll(async () => {
  const testDb = await setupTestDb()
  db = testDb.db
  close = () => testDb.pool.end()
})

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'pfd-fake-plaid-tokens-'))
  output = []
  // Each test starts with no rows from this run.
  await db
    .delete(plaidItems)
    .where(like(plaidItems.plaidItemId, `${itemPrefix}%`))
  await db
    .delete(institutions)
    .where(like(institutions.name, `${labelPrefix}%`))
})

afterAll(async () => {
  if (db) {
    await db
      .delete(plaidItems)
      .where(like(plaidItems.plaidItemId, `${itemPrefix}%`))
    await db
      .delete(institutions)
      .where(like(institutions.name, `${labelPrefix}%`))
  }
  await close?.()
})

describe('loadPlaidTokens', () => {
  it('inserts encrypted items with a plaid institution per label', async () => {
    await writeJson('one.json', fakeFile('1'))
    await writeJson('two.json', fakeFile('2'))
    await writeJson('ignored.txt', fakeFile('3'))

    const summary = await run()
    await rm(dir, { recursive: true })

    expect(summary).toEqual({ inserted: 2, skipped: 0, invalid: 0 })
    const [item] = await itemsFor('1')
    if (!item) throw new Error('item 1 was not inserted')
    expect(item.status).toBe('active')
    expect(item.accessTokenEncrypted).not.toContain('access-fake')
    // Bound to its item_id as AAD.
    expect(
      fakeCrypto.decryptToken(item.accessTokenEncrypted, `${itemPrefix}-1`),
    ).toBe(fakeFile('1').access_token)
    expect(() =>
      fakeCrypto.decryptToken(item.accessTokenEncrypted, `${itemPrefix}-2`),
    ).toThrow()

    const [institution] = await db
      .select()
      .from(institutions)
      .where(eq(institutions.id, item.institutionId))
    expect(institution).toMatchObject({
      name: `${labelPrefix} 1`,
      source: 'plaid',
    })
    expect(await itemsFor('3')).toHaveLength(0)
    expect(output).toContain(`${labelPrefix} 1: inserted`)
  })

  it('reuses an existing plaid institution with the same label', async () => {
    await writeJson('a.json', fakeFile('1'))
    await writeJson('b.json', { ...fakeFile('2'), label: `${labelPrefix} 1` })

    await run()
    await rm(dir, { recursive: true })

    const rows = await db
      .select()
      .from(institutions)
      .where(eq(institutions.name, `${labelPrefix} 1`))
    expect(rows).toHaveLength(1)
  })

  it('skips an existing item without overwriting it', async () => {
    await writeJson('one.json', fakeFile('1'))
    await run()
    const [before] = await itemsFor('1')

    output = []
    await writeJson('one.json', {
      ...fakeFile('1'),
      access_token: 'access-fake-changed',
    })
    const summary = await run()
    await rm(dir, { recursive: true })

    expect(summary).toEqual({ inserted: 0, skipped: 1, invalid: 0 })
    const after = await itemsFor('1')
    expect(after).toHaveLength(1)
    expect(after[0]?.accessTokenEncrypted).toBe(before?.accessTokenEncrypted)
    expect(output).toContain(`${labelPrefix} 1: skipped`)
  })

  it('rejects invalid files and still loads the valid ones', async () => {
    await writeJson('good.json', fakeFile('1'))
    await writeJson('missing-token.json', {
      ...fakeFile('2'),
      access_token: undefined,
    })
    await writeJson('empty-item.json', { ...fakeFile('3'), item_id: ' ' })
    // Broken JSON that contains a fake secret, to check it isn't echoed.
    await writeFile(
      path.join(dir, 'broken.json'),
      `{"access_token": "${fakeFile('4').access_token}"`,
      'utf8',
    )
    await writeJson('array.json', [fakeFile('4')])

    const summary = await run()
    await rm(dir, { recursive: true })

    expect(summary).toEqual({ inserted: 1, skipped: 0, invalid: 4 })
    expect(await itemsFor('2')).toHaveLength(0)
    expect(await itemsFor('3')).toHaveLength(0)
    expect(output).toContain(`${labelPrefix} 2: invalid (access_token)`)
    expect(output).toContain(`${labelPrefix} 3: invalid (item_id)`)
    expect(output.some((l) => l.includes('invalid (not readable JSON)'))).toBe(
      true,
    )
    expectNoSecretsIn(output)
  })

  it('writes nothing on a dry run', async () => {
    await writeJson('existing.json', fakeFile('1'))
    await run()

    output = []
    await writeJson('new.json', fakeFile('2'))
    await writeJson('z-dup.json', {
      ...fakeFile('3'),
      item_id: `${itemPrefix}-2`,
    })
    await writeJson('bad.json', { label: `${labelPrefix} 4` })
    const summary = await run(true)
    await rm(dir, { recursive: true })

    expect(summary).toEqual({ inserted: 1, skipped: 2, invalid: 1 })
    expect(await itemsFor('2')).toHaveLength(0)
    const created = await db
      .select()
      .from(institutions)
      .where(
        inArray(institutions.name, [`${labelPrefix} 2`, `${labelPrefix} 3`]),
      )
    expect(created).toHaveLength(0)
    expect(output).toContain(`${labelPrefix} 2: would insert`)
    expect(output).toContain(`${labelPrefix} 1: would skip`)
    expect(output.at(-1)).toMatch(/^Dry run, nothing written: /)
  })

  it('prints only labels, statuses, and counts', async () => {
    await writeJson('one.json', fakeFile('1'))
    await writeJson('two.json', fakeFile('2'))
    await run()
    await writeJson('three.json', fakeFile('3'))
    await writeJson('bad.json', { ...fakeFile('4'), saved: 42 })
    await run()
    await run(true)
    await rm(dir, { recursive: true })

    expect(payloads.length).toBeGreaterThan(0)
    for (const line of output) {
      expect(line).toMatch(
        /^(Acme Fake Bank \w+ \d: (inserted|skipped|would insert|would skip|invalid \([a-z_, ]+\))|(Done|Dry run, nothing written): \d+ .*\d+ invalid)$/,
      )
    }
    expectNoSecretsIn(output)
  })

  it('throws a safe error for a missing directory', async () => {
    const missing = path.join(dir, 'does-not-exist')
    await expect(
      loadPlaidTokens({
        dir: missing,
        db,
        dryRun: true,
        encrypt: () => '',
        log: (line) => output.push(line),
      }),
    ).rejects.toThrow('Token directory not found or not readable')
    await rm(dir, { recursive: true })
  })
})

describe('resolveTokensDir', () => {
  it('prefers PLAID_TOKENS_DIR', () => {
    expect(
      resolveTokensDir({
        PLAID_TOKENS_DIR: '/fake/override',
        LOCALAPPDATA: '/fake/appdata',
      }),
    ).toBe('/fake/override')
  })

  it('defaults to LOCALAPPDATA/plaid-tokens', () => {
    expect(resolveTokensDir({ LOCALAPPDATA: '/fake/appdata' })).toBe(
      path.join('/fake/appdata', 'plaid-tokens'),
    )
  })

  it('throws when neither is set', () => {
    expect(() => resolveTokensDir({})).toThrow('Set PLAID_TOKENS_DIR')
  })
})
