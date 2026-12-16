/**
 * The one time format in backend log files: ISO 8601 in UTC with a trailing
 * Z and milliseconds, for example "2026-12-16T20:21:31.950Z".
 *
 * Used only at the console boundary of the unattended jobs (sync:all,
 * alerts:check-stale, backup:db, backup:tokens), whose output goes to log
 * files, and for the request log's `time=` field. Library code, `log`
 * callbacks, and Discord alerts never carry a timestamp. A timestamp is the
 * clock's value and nothing else: no host name, user, or path.
 */

/** A clock. Injectable so tests can fix the time. */
export type Clock = () => Date

const systemClock: Clock = () => new Date()

/** "2026-12-16T20:21:31.950Z" (UTC, whatever the machine's time zone is). */
export function logTime(now: Clock = systemClock): string {
  return now().toISOString()
}

/**
 * Put the time in front of a line. A message with several lines gets the
 * same time on each, and an empty line becomes just the time.
 */
export function stampLine(line: string, now: Clock = systemClock): string {
  const time = logTime(now)
  return line
    .split('\n')
    .map((part) => (part === '' ? time : `${time} ${part}`))
    .join('\n')
}

/** console.log with a timestamp. The clock is read once per call. */
export function stampedLog(now?: Clock): (line: string) => void {
  return (line) => console.log(stampLine(line, now))
}

/** console.error with a timestamp. */
export function stampedError(now?: Clock): (line: string) => void {
  return (line) => console.error(stampLine(line, now))
}
