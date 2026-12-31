/**
 * What a source says, made fit to be kept (SCN-1): every secret cut down to its first signs, every text to its length, every path to one form.
 * The print of the code is made here too, so what is stored never comes from code that still holds a secret.
 */
import { CODE_AMOUNT_UNITS, CODE_FINDING_LIMITS, type CodeAmount } from '@nexgile/platform-client'
import { type CodePrint, codePrint, type CodeWindow, maskSecretLines } from '@nexgile/shared/security-scan/fingerprint'
import { cweNumbers, weaknessKind } from '@nexgile/shared/security-scan/weakness-kinds'
import { cleanValue } from '../../audit/clean-text.ts'
import type { Dependency, IncomingFinding } from './types.ts'

const L = CODE_FINDING_LIMITS
/** Lines before and after the flagged ones that are kept to be read. */
const SHOWN_AROUND = 3
const POSTGRES_INTEGER = 2_147_483_647

export interface CleanFinding {
  area: string
  kind: string
  cwe: number[]
  rule: string | null
  key: string | null
  severity: IncomingFinding['severity']
  confidence: NonNullable<IncomingFinding['confidence']>
  title: string
  description: string | null
  steps: string[]
  proposal: string | null
  path: string | null
  startLine: number | null
  endLine: number | null
  code: CodeWindow | null
  print: CodePrint | null
  dependency: Dependency | null
  amount: CodeAmount | null
  advisories: string[]
  url: string | null
  groupKey: string
}

/** The first `max` signs of a text, as a person counts them, or null for an empty one. */
export function cut(text: string | null | undefined, max: number): string | null {
  const trimmed = text?.trim()
  if (!trimmed) return null
  if (trimmed.length <= max) return trimmed
  return [...trimmed].slice(0, max).join('').trimEnd()
}

/** A text of several lines without a secret in it. */
export const withoutSecrets = (text: string): string => maskSecretLines(text.split('\n')).join('\n')
/** The same for each text in a value, such as the answer of an agent. */
export const noSecretsIn = <T>(value: T): T =>
  (typeof value === 'string' ? withoutSecrets(value) : Array.isArray(value) ? value.map(noSecretsIn) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, noSecretsIn(one)])) : value) as T
const words = (text: string | null | undefined, max: number) => (text ? cut(withoutSecrets(text), max) : null)
const oneLine = (text: string | null | undefined, max: number) => (text ? cut(withoutSecrets(text.replace(/\s+/g, ' ')), max) : null)

/** `./src\\a.ts`, `/src/a.ts` and `src/a.ts` are one file; null for what leaves the repository. */
export function cleanPath(path: string | null | undefined): string | null {
  if (!path) return null
  const parts: string[] = []
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return cut(parts.join('/'), L.path)
}

const line = (value: number | null | undefined): number | null => (value !== null && value !== undefined && Number.isInteger(value) && value >= 1 && value <= POSTGRES_INTEGER ? value : null)

function webAddress(url: string | null | undefined): string | null {
  if (!url || url.length > 2048 || !URL.canParse(url)) return null
  const { protocol, username, password, href } = new URL(url)
  return protocol === 'https:' && !username && !password && href.length <= 2048 ? href : null
}

function shownCode(code: CodeWindow, startLine: number, endLine: number): CodeWindow | null {
  const first = Math.max(code.startLine, startLine - SHOWN_AROUND)
  const last = Math.min(code.startLine + code.lines.length - 1, endLine + SHOWN_AROUND, first + L.codeLines - 1)
  if (first > last) return null
  // masked with everything around, because the first line of a key can stand above
  const lines = maskSecretLines(code.lines).slice(first - code.startLine, last - code.startLine + 1)
  return { startLine: first, lines: lines.map((text) => (text.length > L.codeLineChars ? `${[...text].slice(0, L.codeLineChars - 1).join('')}…` : text)) }
}

const amountOf = (amount: CodeAmount | null | undefined): CodeAmount | null =>
  amount && Number.isFinite(amount.value) && amount.value >= 0 && amount.value <= 1e12 && CODE_AMOUNT_UNITS.includes(amount.unit) ? { value: amount.value, unit: amount.unit, of: oneLine(amount.of, 200) } : null

/** The name that a source has for its finding. One that holds a secret is kept as its hash: cut down, two of them could look alike. */
function keyOf(key: string | null | undefined): string | null {
  const kept = cut(key, 500)
  return kept === null || withoutSecrets(kept) === kept ? kept : `sha256:${new Bun.CryptoHasher('sha256').update(kept).digest('hex')}`
}

export function cleanFinding(incoming: IncomingFinding, source: string): CleanFinding {
  // a scanner may quote bytes of a file that PostgreSQL refuses
  const found = cleanValue(incoming) as IncomingFinding
  const rule = oneLine(found.rule, 300)
  const title = oneLine(found.title, L.title) ?? rule ?? '?'
  const cwe = [...new Set([...(found.cwe ?? []), ...cweNumbers(rule ? [rule] : [])])].filter((n) => Number.isInteger(n) && n > 0 && n < 100_000).slice(0, 10)
  const dependency = found.dependency
    ? {
        ecosystem: (cut(found.dependency.ecosystem, 60) ?? 'unknown').toLowerCase(),
        name: oneLine(found.dependency.name, 300) ?? '?',
        version: oneLine(found.dependency.version, 200) ?? '?',
        fixedIn: oneLine(found.dependency.fixedIn, 200),
      }
    : null
  const area = found.area ?? 'security'
  const kind = found.kind ?? (dependency ? 'vulnerable_dependency' : area === 'security' ? weaknessKind({ cwe, ...(rule ? { rule } : {}), title }) : 'other')
  const [startLine, last] = [line(found.startLine), line(found.endLine)]
  const endLine = startLine === null ? null : Math.max(startLine, last ?? startLine)
  const code = found.code && found.code.lines.length > 0 && line(found.code.startLine) !== null ? found.code : null
  return {
    area, kind, cwe, rule, key: keyOf(found.key), severity: found.severity, confidence: found.confidence ?? 'likely', title,
    description: words(found.description, L.text),
    steps: (found.steps ?? []).map((step) => oneLine(step, L.step)).filter((step) => step !== null).slice(0, L.steps),
    proposal: words(found.proposal, L.text),
    path: cleanPath(found.path), startLine, endLine,
    code: code && startLine !== null ? shownCode(code, startLine, endLine!) : null,
    print: code && startLine !== null ? codePrint(code, startLine, endLine!) : null,
    dependency, amount: amountOf(found.amount), advisories: [...new Set((found.advisories ?? []).map((id) => oneLine(id, 60)).filter((id) => id !== null))].slice(0, 20),
    url: webAddress(found.url),
    groupKey: dependency ? `package:${dependency.ecosystem}:${dependency.name}` : kind === 'other' ? `rule:${source}:${rule ?? title}` : `${area}:${kind}`,
  }
}
