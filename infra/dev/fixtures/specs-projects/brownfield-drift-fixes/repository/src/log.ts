/** Days a log line is kept before the nightly clean-up deletes it. */
export const RETENTION_DAYS = 7

export function logLine(time: Date, path: string, status: number): string {
  return JSON.stringify({ time: time.toISOString(), path, status })
}
