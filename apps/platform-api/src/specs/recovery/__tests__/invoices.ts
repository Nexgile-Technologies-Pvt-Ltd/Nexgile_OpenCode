/**
 * WHL-7: a made-up product that nobody built yet (invoices of a small company), and scripted agents that make a tree of what people
 * wrote for it. They know nothing but their prompt, as the ones of shop.ts.
 */
import type { SpecAgentJobRequest } from '@nexgile/spec-model'

export const BRIEF = `# Invoices

Written by the head of finance, 24 November 2026.

An invoice is received by email, or a clerk uploads the file.
Up to 5,000 EUR one approval is enough.
There is a list of suppliers.
Later: an export for the tax adviser.
The product never pays an invoice; that is done at the bank.`

export const MINUTES = `Meeting of 10 December 2026

An approval by one person is enough up to 10,000 EUR.
Somebody who is away names a deputy.`

/** What the documents ask for, by a word of their lines. */
interface Topic {
  code: string
  under: string | null
  name: string
  line: RegExp
  later?: true
}
const TOPICS: Topic[] = [
  { code: 'INV-REC', under: 'INV', name: 'Receiving an invoice', line: /received/ },
  { code: 'INV-APP', under: 'INV', name: 'Approving an invoice', line: /approval/ },
  { code: 'INV-DEP', under: 'INV', name: 'Naming a deputy', line: /deputy/ },
  { code: 'SUP', under: null, name: 'Keeping the suppliers', line: /suppliers/ },
  { code: 'EXP', under: null, name: 'Export for the tax adviser', line: /export/, later: true },
]
const NOT_WANTED = /never (?:pays|sends)/

export interface PlanItem {
  key: string
  name: string
  text: string
}
export interface PlanFinding {
  id: string
  kind: string
  name: string
}
export type PlanAsked =
  | { step: 'read'; items: PlanItem[] }
  | { step: 'tree' | 'repair'; findings: PlanFinding[]; pages: Array<{ key: string; name: string }>; prompt: string }
  | { step: 'compare'; features: Array<{ code: string; findings: string[] }>; prompt: string }

const plain = (s: string) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
const inside = (prompt: string, tag: string) => new RegExp(`<untrusted_${tag}>\\n([\\s\\S]*?)\\n</untrusted_${tag}>`).exec(prompt)?.[1] ?? ''

/** What a prompt about a product without code asks, from its text alone; null: it is about something else. */
export function plannedOf(prompt: string): PlanAsked | null {
  if (prompt.startsWith('# Specs agent job: what do these documents want of a new product')) return { step: 'read', items: [...prompt.matchAll(/<untrusted_piece key="(\w+)" name="([^"]*)">\n([\s\S]*?)\n<\/untrusted_piece>/g)].map((m) => ({ key: m[1]!, name: plain(m[2]!), text: m[3]! })) }
  if (prompt.startsWith('# Specs agent job: where do the documents of a new product')) return { step: 'compare', prompt, features: inside(prompt, 'findings').split(/\n(?=[A-Z])/).map((t) => ({ code: t.split(' ')[0]!, findings: [...t.matchAll(/^ {2}- (\w+) /gm)].map((m) => m[1]!) })) }
  const isTree = prompt.startsWith('# Specs agent job: one tree of all features of a new product')
  if (!isTree && !(prompt.startsWith('# Specs agent job: ') && prompt.includes('nothing of it is built yet'))) return null
  const findings = [...prompt.matchAll(/^- (\w+) \[([^\]]*)\] (.*?)(?: \(under: .*?\))?(?:: .*)?$/gm)].map((m) => ({ id: m[1]!, kind: m[2]!, name: plain(m[3]!) }))
  return { step: isTree ? 'tree' : 'repair', findings, pages: [...inside(prompt, 'pages').matchAll(/^- (P\d+) (?:[A-Z][A-Z0-9-]* )?"(.*?)"(?:[,;] .*)?$/gm)].map((m) => ({ key: m[1]!, name: plain(m[2]!) })), prompt }
}

const block = (language: string, value: unknown) => `I sorted them.\n\n\`\`\`${language}\n${JSON.stringify(value)}\n\`\`\``

/** Each document by itself, as the prompt wants it. */
const reads = (items: readonly PlanItem[]): string => {
  const lines = (i: PlanItem) => i.text.split('\n').filter((l) => l.trim() !== '')
  return block('product-part', {
    pieces: items.map((i) => ({ piece: i.key, is: 'several' })),
    features: items.flatMap((i) => TOPICS.flatMap((t) => {
      const own = lines(i).filter((l) => t.line.test(l))
      return own.length === 0 ? [] : [{ name: t.name, does: `Somebody does this: ${t.name}.`, from: [i.key], says: own.filter((l) => /\d/.test(l)), ...(own.some((l) => l.startsWith('Later')) ? { later: true } : {}) }]
    })),
    leftOut: items.flatMap((i) => lines(i).filter((l) => NOT_WANTED.test(l)).map((l) => ({ why: 'not_wanted', text: l, from: [i.key] }))),
  })
}

const IDEA = { code: 'LOG', name: 'Seeing who did what', does: 'An auditor sees each step.', under: null, from: [], requirements: 3, idea: 'An auditor asks for it from the first day.' }
const QUESTIONS = [{ ask: 'Shall invoices on paper be scanned?', why: 'It adds a feature.', answers: [{ say: 'No, email only', for: 'Less to build', against: 'Paper is typed by hand' }, { say: 'Yes', for: 'Everything is in one place', against: 'Somebody scans' }], recommended: 1 }]
const NEEDS = ['Who approves when a manager is away?']

const makes = ({ findings, pages }: { findings: readonly PlanFinding[]; pages: ReadonlyArray<{ key: string; name: string }> }): string => {
  const idsOf = (name: string) => findings.filter((f) => f.kind.startsWith('feature') && f.name === name).map((f) => f.id)
  const wanted = TOPICS.filter((t) => idsOf(t.name).length > 0)
  return block('product-tree', {
    features: [
      ...(wanted.some((t) => t.under === 'INV') ? [{ code: 'INV', name: 'Handling invoices', does: 'A clerk handles invoices.', under: null, from: [], requirements: 2 }] : []),
      ...wanted.map((t) => ({ code: t.code, name: t.name, does: `Somebody does this: ${t.name}.`, under: t.under, from: idsOf(t.name), requirements: 6, page: pages.find((p) => p.name === t.name)?.key, ...(t.later ? { later: true } : {}) })),
      ...pages.filter((p) => !wanted.some((t) => t.name === p.name)).map((p, i) => ({ code: `PAG${i + 1}`, name: p.name, does: 'A page that is there.', under: null, from: [], page: p.key })),
      ...(wanted.length > 2 ? [IDEA] : []),
    ],
    leftOut: findings.filter((f) => f.kind.startsWith('left out')).map((f) => ({ why: 'not_wanted', text: f.name, from: [f.id] })),
    questions: QUESTIONS,
    needs: NEEDS,
  })
}

/** What an agent that makes no mistake answers to a prompt about a product without code; undefined: it is about something else. */
export function plans(request: Pick<SpecAgentJobRequest, 'prompt'>): string | undefined {
  const asked = plannedOf(request.prompt)
  if (asked === null) return undefined
  if (asked.step === 'read') return reads(asked.items)
  if (asked.step === 'tree') return makes(asked)
  if (asked.step === 'compare') return block('product-tree-differs', { compared: asked.features.map((f) => ({ feature: f.code, about: 'Up to which amount is one approval enough?', a: f.findings[0], aSays: '5,000 EUR', b: f.findings[1], bSays: '10,000 EUR', verdict: 'contradicts', text: 'The brief says 5,000 EUR, and the minutes say 10,000 EUR.', short: 'brief: 5,000 EUR, minutes: 10,000 EUR' })) })
  return block('product-tree-repair', { places: [{ from: asked.findings.map((f) => f.id), new: { code: 'MISC', name: 'What was not sorted', does: 'It is there.', under: null } }] })
}
