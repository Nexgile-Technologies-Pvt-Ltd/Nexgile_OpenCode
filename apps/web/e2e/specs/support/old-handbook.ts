/**
 * OLD-4: the old handbook of the made-up life insurer `policy-demo` (infra/dev/fixtures/policy-demo-handbook.md), the 60 rules that
 * its code decides, and an agent that reads both and makes no mistake: what it says of each rule is planned by hand in
 * apps/platform-api/bench/old-systems/handbook.json.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OldSpecDifferenceKind } from '@nexgile/platform-client'
import { pdfFile } from '../../../../../packages/file-readers/src/testing/pdf-file.ts'

const ROOT = join(import.meta.dirname, '../../../../..')
const FIXTURES = join(ROOT, 'infra/dev/fixtures')
const text = readFileSync(join(FIXTURES, 'policy-demo-handbook.md'), 'utf8')
const PLAN = JSON.parse(readFileSync(join(ROOT, 'apps/platform-api/bench/old-systems/handbook.json'), 'utf8')) as {
  rules: Record<string, Array<{ text: string; at: string; lines: number; is: 'same' | Exclude<OldSpecDifferenceKind, 'only_handbook'>; says?: string; silent?: string }>>
  onlyHandbook: string[]
}

export interface HandbookRule {
  /** `REQ-CLA-003`. */
  ref: string
  text: string
  is: 'same' | Exclude<OldSpecDifferenceKind, 'only_handbook'>
  says: string | null
  silent: string | null
  code: { path: string; lineFrom: number; lineTo: number; quote: string }
}

/** What the rules are about, by program. */
const SUBJECTS = {
  contracts: { title: 'Contracts and premiums', key: 'CON', programs: ['POLNEW01', 'PRMCALC1', 'PRMDUE02'] },
  claims: { title: 'Claims', key: 'CLA', programs: ['CLMPAY02', 'ClaimService', 'BeneficiaryRules'] },
  leaving: { title: 'Leaving, loans and the bonus', key: 'LEA', programs: ['SURREND1', 'YEAREND1', 'CancellationService'] },
  selling: { title: 'Agents and the portal', key: 'SEL', programs: ['AGTCOMM1', 'DiscountTable', 'ReminderMailJob', 'AccessFilter'] },
} as const
export type Subject = keyof typeof SUBJECTS

/** The rules of a subject, each with the lines of the demo system that it rests on. */
export function rulesOf(subject: Subject): HandbookRule[] {
  const { key, programs } = SUBJECTS[subject]
  return programs
    .flatMap((program) => Object.entries(PLAN.rules).filter(([file]) => file.includes(`/${program}.`)))
    .flatMap(([file, rules]) => {
      const lines = readFileSync(join(FIXTURES, file), 'utf8').split('\n')
      return rules.map((r) => {
        const from = lines.findIndex((l) => l.includes(r.at)) + 1
        const quote = lines.slice(from - 1, from - 1 + r.lines).join('\n')
        return { text: r.text, is: r.is, says: r.says ?? null, silent: r.silent ?? null, code: { path: file.slice(file.indexOf('/') + 1), lineFrom: from, lineTo: from + r.lines - 1, quote } }
      })
    })
    .map((r, i) => ({ ref: `REQ-${key}-${String(i + 1).padStart(3, '0')}`, ...r }))
}
export const titleOf = (subject: Subject): string => SUBJECTS[subject].title
export const ONLY_HANDBOOK: readonly string[] = PLAN.onlyHandbook

/** The pages of the handbook, by their numbers. */
const pages = new Map([...text.matchAll(/<!-- page (\d+) -->\n\n([\s\S]*?)(?=<!-- page|$)/g)].map((m) => [Number(m[1]), m[2]!.trim()]))
/** The page that a sentence stands on. */
export const pageOf = (says: string): number => [...pages].find(([, words]) => words.includes(says))![0]

/** Lines as a printed page breaks them. */
const wrapped = (paragraph: string): string[] => paragraph.split(' ').reduce<string[]>((lines, word) => ((lines.at(-1) ?? '').length + word.length < 68 && lines.length > 0 ? [...lines.slice(0, -1), `${lines.at(-1)} ${word}`] : [...lines, word]), [])
/** The handbook as a PDF: every sentence stands on its page, and the pages between have nothing but their number. */
export const handbookPdf = (): Uint8Array =>
  pdfFile(
    Array.from({ length: Math.max(...pages.keys()) }, (_, i) => {
      const words = pages.get(i + 1)
      return { lines: words === undefined ? [`Harbour Life, page ${i + 1}`] : words.split('\n\n').flatMap((p) => [...wrapped(p.replace(/^#+ /, '')), '']) }
    }),
  )

const flat = (s: string) => s.replace(/\s+/g, ' ')
const unescaped = (s: string) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
const titleFor = (rule: HandbookRule) => `What holds for ${rule.ref}?`

/**
 * The answer of the agent that compares; undefined: the question is about something else. Going from the handbook to the documents it
 * finds the values and the conditions, going from the rules to the handbook the rest. The words of a request: `promptOf` in rule-verdicts.ts.
 */
export function handbookAnswer(prompt: string, rules: ReadonlyArray<HandbookRule & { documentId: string }>): { content: string } | undefined {
  if (prompt.includes("compare old specs with today's documents")) {
    const files = [...prompt.matchAll(/<untrusted_old_spec file="(F\d+)"[^>]*>\n([\s\S]*?)\n<\/untrusted_old_spec>/g)].map(([, file, words]) => ({ file: file!, words: flat(unescaped(words!)) }))
    const answer = files.map(({ file, words }) => ({
      file,
      covered: rules.some((r) => r.says && words.includes(r.says)),
      differs: rules.flatMap((r) => ((r.is === 'value' || r.is === 'condition') && words.includes(r.says!) ? [{ title: titleFor(r), old: r.says, document: r.documentId, rule: r.ref, now: r.text, kind: r.is, ...(r.silent ? { silent: r.silent } : {}) }] : [])),
      onlyOld: ONLY_HANDBOOK.flatMap((says) => (words.includes(says) ? [{ old: says, code: 'not_found' }] : [])),
    }))
    return { content: `I read them.\n\n\`\`\`old-specs\n${JSON.stringify({ files: answer })}\n\`\`\`` }
  }
  if (prompt.includes('what do the old handbooks say about these rules?')) {
    const files = [...prompt.matchAll(/<untrusted_old_spec file="(F\d+)"[^>]*>\n([\s\S]*?)\n<\/untrusted_old_spec>/g)].map(([, file, words]) => ({ file: file!, words: flat(unescaped(words!)) }))
    const answer = [...prompt.matchAll(/<untrusted_rule rule="(R\d+)"[^>]*>([^<]*)<\/untrusted_rule>/g)].map(([, key, words]) => {
      const rule = rules.find((r) => r.text === unescaped(words!))
      const at = rule?.says ? files.filter((f) => f.words.includes(rule.says!)) : []
      return { rule: key, passages: at.map(({ file }) => ({ file, quote: rule!.says, ...(rule!.is === 'same' ? { says: 'same' } : { says: 'differs', kind: rule!.is, title: titleFor(rule!), ...(rule!.silent ? { silent: rule!.silent } : {}) }) })) }
    })
    return { content: `I looked.\n\n\`\`\`rules-in-old-specs\n${JSON.stringify({ rules: answer })}\n\`\`\`` }
  }
  return undefined
}
