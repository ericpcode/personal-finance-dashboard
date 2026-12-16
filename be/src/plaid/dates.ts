/** Local calendar date as YYYY-MM-DD (what a person means by "today"). */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The local date `days` before `d`. */
export function daysBefore(d: Date, days: number): string {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate() - days)
  return localDate(copy)
}
