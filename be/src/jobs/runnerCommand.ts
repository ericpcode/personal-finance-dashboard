/**
 * npm run jobs:runner -- --show | --set local | --set container
 *
 * Reads or changes the active runner (see runnerSetting.ts). Prints only
 * fixed text and the two runner words. Exit codes: 0 done, 1 could not read
 * or change the setting, 2 bad usage or no DATABASE_URL.
 */
import type { Database } from '../db/client.js'
import {
  isRunner,
  readRunnerSetting,
  writeRunnerSetting,
} from './runnerSetting.js'

export const USAGE = 'Usage: jobs:runner --show | --set local | --set container'
const TABLE_MISSING = 'table missing, run db:migrate first'
const UNREACHABLE = 'database unreachable'

export async function runnerCommand(
  args: readonly string[],
  db: Pick<Database, 'select' | 'insert'>,
  print: (line: string) => void,
  now: Date = new Date(),
): Promise<number> {
  if (args.length === 1 && args[0] === '--show') {
    const setting = await readRunnerSetting(db)
    switch (setting.kind) {
      case 'set':
        print(`active runner: ${setting.runner}`)
        return 0
      case 'unset':
        print('active runner: local (default, no row)')
        return 0
      case 'table_missing':
        print(`active runner: unknown (${TABLE_MISSING})`)
        return 1
      case 'unreadable':
        print(`active runner: unknown (${UNREACHABLE})`)
        return 1
    }
  }
  if (args.length === 2 && args[0] === '--set' && isRunner(args[1])) {
    const failure = await writeRunnerSetting(db, args[1], now)
    if (failure === null) {
      print(`active runner set to ${args[1]}`)
      return 0
    }
    print(
      `not changed (${failure === 'table_missing' ? TABLE_MISSING : UNREACHABLE})`,
    )
    return 1
  }
  print(USAGE)
  return 2
}
