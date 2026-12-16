/**
 * The compiled layout the image depends on: src/ and scripts/ compile to
 * dist/src and dist/scripts, the server starts from dist/src/index.js, and the
 * migrations folder sits where the compiled schema check looks for it
 * (dist/migrations). Source checks only: no Docker here.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_JOURNAL } from '../src/db/schemaCheck.js'

const ROOT = join(import.meta.dirname, '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const dockerfile = read('Dockerfile')
const pkg = JSON.parse(read('package.json')) as {
  scripts: Record<string, string>
}

describe('the compiled layout', () => {
  it('compiles src and scripts together, so dist has src/ and scripts/', () => {
    const build = JSON.parse(read('tsconfig.build.json')) as {
      compilerOptions: { rootDir: string; outDir: string }
      include: string[]
      exclude: string[]
    }
    expect(build.compilerOptions.rootDir).toBe('.')
    expect(build.compilerOptions.outDir).toBe('dist')
    expect(build.include).toEqual(['src', 'scripts'])
    expect(build.exclude).toEqual(['src/**/*.test.ts', 'scripts/**/*.test.ts'])
  })

  it('npm start and the image run the same entry file', () => {
    expect(pkg.scripts.start).toBe('node dist/src/index.js')
    expect(dockerfile).toContain('CMD ["node", "dist/src/index.js"]')
  })

  it('the image builds with the scripts in the context', () => {
    expect(dockerfile).toMatch(/^COPY scripts \.\/scripts$/m)
  })

  it('the migrations folder goes where the compiled code looks for it', () => {
    // From dist/src/db, ../../migrations is dist/migrations.
    expect(dockerfile).toMatch(/^COPY .*migrations \.\/dist\/migrations$/m)
    expect(DEFAULT_JOURNAL.pathname).toMatch(
      /\/migrations\/meta\/_journal\.json$/,
    )
    expect(
      new URL(
        '../../migrations/meta/_journal.json',
        'file:///app/dist/src/db/schemaCheck.js',
      ).pathname,
    ).toBe('/app/dist/migrations/meta/_journal.json')
  })

  it('the .dockerignore keeps secrets and tests out of the build context', () => {
    const ignored = read('.dockerignore').split(/\r?\n/)
    for (const pattern of ['.env', '.env.*', 'node_modules', 'test', '*.log']) {
      expect(ignored, pattern).toContain(pattern)
    }
  })
})
