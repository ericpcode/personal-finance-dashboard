/**
 * Build one alert from the catalog and print it. Sends only with --send:
 *
 *   npm run alerts:test -- --severity P2          (dry run)
 *   npm run alerts:test -- --severity P2 --send   (posts to your webhook)
 *   npm run alerts:test -- --id backup_stale --send
 *
 * Needs the Discord settings only for --send. Prints fixed text and counts,
 * never a webhook URL. See docs/ALERTS.md.
 */
import { runAlertsTest } from '../src/alerts/testCommand.js'

runAlertsTest({
  argv: process.argv.slice(2),
  env: process.env,
  log: (line) => console.log(line),
}).then(
  (code) => {
    process.exitCode = code
  },
  () => {
    console.error('alerts:test failed unexpectedly (details hidden)')
    process.exitCode = 2
  },
)
