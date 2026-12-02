/**
 * OPS-10 step 4: the manual parts of the launch gate are sign-off lines in `docs/launch/<product>.md`:
 *
 *   - [x] G08 Pen test retest letter (checked by Aryan, 2027-01-20, https://drive.example/private/retest)
 *
 * The row id, the label of the sign-off (as `CHECKS` names it), who checked, the day it was checked and a link to the
 * private record (never the record itself). A line counts only when it is ticked, has a name, a real date that is not in
 * the future, and a link; a date older than the sign-off's window (30 or 90 days, set on the check) counts as missing.
 * Every other case is "missing", with the reason.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Product = 'cloud' | 'specs'

/** One sign-off a check needs: the row's `label`, and how old it may be (none: it never expires). */
export interface SignoffSpec {
  label: string
  windowDays?: number
}

export interface SignoffLine {
  /** 1-based line of the file */
  line: number
  checked: boolean
  id: string
  label: string
  by: string | null
  date: string | null
  link: string | null
  raw: string
}

export interface SignoffAnswer {
  outcome: 'pass' | 'missing'
  detail: string
  evidence?: string
}

export const SIGNOFF_FILES: Record<Product, string> = { cloud: 'docs/launch/cloud.md', specs: 'docs/launch/specs.md' }

const LINE = /^\s*-\s+\[( |x|X)\]\s+([GSP]\d{2}|GA\d{2})\s+(.+?)\s*$/
const TAIL = /^(.*?)\s*\(checked by\s+([^,()]*?)\s*(?:,\s*([^,()]*?)\s*)?(?:,\s*([^\s,()]+)\s*)?\)$/i
const DAY = /^\d{4}-\d{2}-\d{2}$/
const LINK = /^(https:\/\/\S+|#\d+|[A-Za-z0-9._/-]+\.md(?:#[\w-]+)?)$/

/** Normalises a label for matching: case, spaces and a trailing full stop do not matter. */
export function labelKey(label: string): string {
  return label.toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '').trim()
}

/** Every sign-off line of a file (lines that do not look like one are left alone). */
export function parseSignoffs(text: string): SignoffLine[] {
  const out: SignoffLine[] = []
  text.split(/\r?\n/).forEach((raw, index) => {
    const m = LINE.exec(raw)
    if (!m) return
    const rest = m[3]!
    const tail = TAIL.exec(rest)
    out.push({
      line: index + 1,
      checked: m[1] !== ' ',
      id: m[2]!,
      label: (tail ? tail[1]! : rest).trim(),
      by: tail?.[2]?.trim() || null,
      date: tail?.[3]?.trim() || null,
      link: tail?.[4]?.trim() || null,
      raw: raw.trim(),
    })
  })
  return out
}

/** Whole days from `day` (UTC midnight) to `now`. */
function ageDays(day: string, now: Date): number {
  return Math.floor((now.getTime() - Date.parse(`${day}T00:00:00Z`)) / 86_400_000)
}

/** Is `day` a real calendar day (2027-02-30 is not)? */
function realDay(day: string): boolean {
  if (!DAY.test(day)) return false
  const parsed = new Date(`${day}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day
}

/** The sign-offs of one product's file, read once per run. */
export class SignoffBook {
  readonly lines: SignoffLine[]
  readonly exists: boolean

  constructor(
    readonly file: string,
    text: string | null,
    readonly now: Date,
  ) {
    this.lines = text === null ? [] : parseSignoffs(text)
    this.exists = text !== null
  }

  static read(repoRoot: string, product: Product, now: Date): SignoffBook {
    const file = SIGNOFF_FILES[product]
    const path = join(repoRoot, file)
    return new SignoffBook(file, existsSync(path) ? readFileSync(path, 'utf8') : null, now)
  }

  /** The answer for row `id`'s sign-off `spec`: the newest matching line decides. */
  answer(id: string, spec: SignoffSpec): SignoffAnswer {
    const name = `${id} ${spec.label}`
    if (!this.exists) return { outcome: 'missing', detail: `sign-off "${name}" missing: ${this.file} does not exist` }
    const lines = this.lines.filter((l) => l.id === id && labelKey(l.label) === labelKey(spec.label))
    if (lines.length === 0) return { outcome: 'missing', detail: `sign-off "${name}" missing: no line in ${this.file}` }
    // With several lines (a sign-off repeated each month), the newest real date counts
    const dated = lines.filter((l) => l.date && realDay(l.date)).sort((a, b) => (a.date! < b.date! ? 1 : -1))
    const line = dated[0] ?? lines[lines.length - 1]!
    const at = `${this.file}:${line.line}`
    const problem = this.problem(line, spec)
    if (problem) return { outcome: 'missing', detail: `sign-off "${name}" missing: ${problem} (${at})` }
    return { outcome: 'pass', detail: `signed off by ${line.by} on ${line.date}`, evidence: `${at} ${line.link}` }
  }

  private problem(line: SignoffLine, spec: SignoffSpec): string | null {
    if (!line.checked) return 'not ticked'
    if (!line.by) return 'no "checked by" name'
    if (!line.date) return 'no date'
    if (!realDay(line.date)) return `"${line.date}" is not a date (YYYY-MM-DD)`
    if (!line.link) return 'no link to the record'
    if (!LINK.test(line.link)) return `"${line.link}" is not a link (https://…, #123 or a repository .md file)`
    const age = ageDays(line.date, this.now)
    if (age < 0) return `dated ${line.date}, in the future`
    if (spec.windowDays !== undefined && age > spec.windowDays) return `dated ${line.date}, ${age} days ago (at most ${spec.windowDays})`
    return null
  }
}
