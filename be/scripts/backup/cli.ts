/**
 * Shared entry-point wrapper for the backup and restore scripts. Prints only
 * error messages known to be free of secrets; anything else gets a fixed
 * message, since driver, docker, and parse errors can carry values.
 */
import { BackupCryptoError } from '../../src/security/fileCrypto.js'
import { SafeError } from '../plaidTokenLoader.js'

const ENV_MESSAGE =
  /^(Invalid environment variables|[A-Z_]+ is not set|[A-Z_]+ must )/

/** The message to print for an error: its own if safe, else a fixed one. */
export function safeErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof SafeError || error instanceof BackupCryptoError) {
    return error.message
  }
  if (error instanceof Error && ENV_MESSAGE.test(error.message)) {
    return error.message
  }
  return fallback
}

export function runCli(main: () => Promise<number>, fallback: string): void {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (error: unknown) => {
      console.error(safeErrorMessage(error, fallback))
      process.exitCode = 1
    },
  )
}
