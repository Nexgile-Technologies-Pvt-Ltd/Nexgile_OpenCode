/**
 * The log guard of PLT-09 (step 11): secret values written in the integration tests are random 40-character strings
 * from `guardedValue()`, and none of them may appear in logs, job payloads, error responses or audit details.
 *
 * - `guardedValue()` makes a value and remembers it (and appends it to `NEXGILE_SECRET_GUARD_FILE` when
 *   `bun run test:platform` sets it, so the runner can search the output of every file at the end);
 * - test worlds register what they produce with `guardText()` (each app's log lines, every answer text, the
 *   lines of spawned processes);
 * - `checkGuardedValues(admin)` searches those texts and the database's `jobs` and `audit_events` rows; orgsWorld's
 *   `close()` runs it before the database is dropped, so a leak fails the file that caused it.
 */
import { appendFileSync } from 'node:fs'
import type { SQL } from 'bun'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const values = new Set<string>()
const sources: Array<{ name: string; read: () => readonly string[] }> = []

/** Name of the variable that holds the file of every guarded value of a `test:platform` run. */
export const SECRET_GUARD_FILE_VAR = 'NEXGILE_SECRET_GUARD_FILE'

/** A random 40-character secret value that the guard watches for. */
export function guardedValue(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(40))
  let out = ''
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]
  values.add(out)
  const file = process.env[SECRET_GUARD_FILE_VAR]
  if (file) appendFileSync(file, `${out}\n`)
  return out
}

/** The values made so far (for tests of the guard itself). */
export function guardedValues(): string[] {
  return [...values]
}

/** Registers texts the guard searches: log lines, answers, process output. `read` is called at check time. */
export function guardText(name: string, read: () => readonly string[]): void {
  sources.push({ name, read })
}

/** The guarded values that occur in `text`. */
export function guardedValuesIn(text: string, among: Iterable<string> = values): string[] {
  const found: string[] = []
  for (const v of among) if (text.includes(v)) found.push(v)
  return found
}

export interface GuardReport {
  values: number
  /** Texts searched, by source (`logs`, `answers`, `process`, `jobs`, `audit_events`). */
  searched: Record<string, number>
  /** `<source>: <first characters of the value>` for each find. */
  found: string[]
}

/** Searches every registered text and, with `admin`, the `jobs` payloads and `audit_events` rows of that database. */
export async function checkGuardedValues(admin?: SQL): Promise<GuardReport> {
  const report: GuardReport = { values: values.size, searched: {}, found: [] }
  if (values.size === 0) return report
  const search = (name: string, texts: readonly string[]) => {
    report.searched[name] = (report.searched[name] ?? 0) + texts.length
    for (const t of texts) for (const v of guardedValuesIn(t)) report.found.push(`${name}: ${v.slice(0, 6)}…`)
  }
  for (const s of sources) search(s.name, s.read())
  if (admin) {
    const jobs = (await admin`select payload::text as t from jobs`) as Array<{ t: string }>
    search('jobs', jobs.map((r) => r.t))
    const audit = (await admin`select row_to_json(a)::text as t from audit_events a`) as Array<{ t: string }>
    search('audit_events', audit.map((r) => r.t))
  }
  report.found = [...new Set(report.found)]
  return report
}

/** One line for the test output: what was searched and that nothing was found (or what was). */
export function describeGuard(r: GuardReport): string {
  const searched = Object.entries(r.searched)
    .map(([k, n]) => `${n} ${k}`)
    .join(', ')
  return r.found.length === 0
    ? `[log guard] ${r.values} secret values; searched ${searched}: none found`
    : `[log guard] ${r.values} secret values; searched ${searched}: FOUND ${r.found.length} (${r.found.slice(0, 5).join('; ')})`
}
