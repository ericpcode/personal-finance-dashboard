/**
 * A fake rclone for tests: a Spawner that behaves like the few rclone
 * commands the offsite code uses, over a temporary folder that plays the
 * remote. No process starts, no network is used, and there is no login.
 *
 * It records every call (the arguments, never anything secret) so tests can
 * prove which subcommands ran, and it can be told to fail in chosen ways.
 */
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { ProcessHandle, Spawner } from '../../scripts/backup/docker.js'

export interface FakeRcloneOptions {
  /** Folder that plays the remote: <root>/<remote>/<path...>. */
  root: string
}

export interface Call {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
}

export interface FakeRclone {
  spawner: Spawner
  calls: Call[]
  /** The subcommand of each call, in order. */
  subcommands(): string[]
  /** Make the next call(s) of a subcommand exit with a code (and stderr). */
  failNext(sub: string, code: number, stderr?: string, times?: number): void
  /** Make uploaded files end up different (size) on the remote. */
  corruptUploads(on: boolean): void
  /** Make listings hide a file name (as if the upload never landed). */
  hide(name: string): void
  /** Names currently on the fake remote folder, e.g. 'store:pfd/db'. */
  remoteNames(remoteDir: string): string[]
  /** Put a file on the fake remote directly. */
  seed(remoteDir: string, name: string, content: Buffer): void
  /** Never report MD5s in listings. */
  noHashes(on: boolean): void
}

function handle(stdout: string, code: number, stderr = ''): ProcessHandle {
  return {
    stdout: Readable.from([Buffer.from(stdout)]),
    stdin: null,
    exit: Promise.resolve(code),
    stderr: () => stderr,
    kill: () => {},
  }
}

export function createFakeRclone(options: FakeRcloneOptions): FakeRclone {
  const calls: Call[] = []
  const failures: {
    sub: string
    code: number
    stderr: string
    left: number
  }[] = []
  const hidden = new Set<string>()
  let corrupt = false
  let hashes = true

  const folder = (remoteDir: string) => {
    const [remote, ...rest] = remoteDir.split(':')
    return path.join(options.root, remote ?? '', ...rest.join(':').split('/'))
  }

  const spawner: Spawner = (command, args, { env }) => {
    calls.push({ command, args: [...args], env })
    // args: --config <file> --quiet <sub> ...rest (sub is the 4th argument)
    const sub = args[3] ?? ''
    const rest = args.slice(4)
    const fail = failures.find((f) => f.sub === sub && f.left > 0)
    if (fail) {
      fail.left--
      return handle('', fail.code, fail.stderr)
    }
    if (sub === 'version') return handle('rclone v0.0.0-fake\n', 0)
    if (sub === 'lsjson') {
      const dir = folder(rest.at(-1) ?? '')
      let names: string[]
      try {
        names = readdirSync(dir)
      } catch {
        return handle('', 3, 'directory not found')
      }
      const items = names
        .filter((n) => !hidden.has(n))
        .map((n) => {
          const buf = readFileSync(path.join(dir, n))
          return {
            Name: n,
            Size: buf.length,
            ...(hashes
              ? { Hashes: { md5: createHash('md5').update(buf).digest('hex') } }
              : {}),
          }
        })
      return handle(JSON.stringify(items), 0)
    }
    if (sub === 'copyto') {
      const flags = rest.filter((a) => a.startsWith('--'))
      const [src, dst] = rest.filter((a) => !a.startsWith('--'))
      const remoteSrc =
        !!src && /^[A-Za-z0-9_-]+:/.test(src) && !/^[A-Za-z]:[\\/]/.test(src)
      if (remoteSrc) {
        writeFileSync(dst!, readFileSync(folder(src!)))
        return handle('', 0)
      }
      const target = folder(dst!)
      let exists = true
      try {
        statSync(target)
      } catch {
        exists = false
      }
      if (exists && flags.includes('--ignore-existing')) return handle('', 0)
      mkdirSync(path.dirname(target), { recursive: true })
      const content = readFileSync(src!)
      writeFileSync(
        target,
        corrupt ? content.subarray(0, content.length - 1) : content,
      )
      return handle('', 0)
    }
    return handle('', 2, 'unknown command')
  }

  return {
    spawner,
    calls,
    subcommands: () => calls.map((c) => c.args[3] ?? ''),
    failNext: (sub, code, stderr = '', times = 1) => {
      failures.push({ sub, code, stderr, left: times })
    },
    corruptUploads: (on) => {
      corrupt = on
    },
    hide: (name) => {
      hidden.add(name)
    },
    remoteNames: (remoteDir) => {
      try {
        return readdirSync(folder(remoteDir)).sort()
      } catch {
        return []
      }
    },
    seed: (remoteDir, name, content) => {
      const dir = folder(remoteDir)
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, name), content)
    },
    noHashes: (on) => {
      hashes = !on
    },
  }
}
