/**
 * OLD-4: the made-up rules of an insurance, as its code decides them, an old handbook that says some of them otherwise, and a
 * scripted agent that reads both and makes no mistake. One difference of each kind and more, two rules that no handbook has, one that it
 * has in other units, and one thing that only the handbook has.
 */
import type { SpecAgentJobRequest } from '@nexgile/spec-model'
import { signsOf } from '../../../knowledge/chunk-pages.ts'
import { unbreakTags } from '../../../knowledge/chunker.ts'
import { documentsOf, evidence, filesOf, reply, scene, SECRET, w, type Scene } from './world.ts'

export const RULES = {
  age: 'A customer is at most 65 years old on the day the policy begins.',
  reminder: 'The first reminder goes out 14 days after the premium is due.',
  loan: 'A loan is at most 80 % of the surrender value.',
  young: 'The rate for young customers holds from 1 January 2019.',
  approval: 'A payment of more than 10,000 euros needs a second approval.',
  commission: 'Commission is taken back when a policy ends within 24 months.',
  waiting: 'A claim in the first 36 months is checked by hand.',
  fee: 'The fee for a reminder is 5.00 euros.',
  cancel: 'A policy can be cancelled in its first 2 years.',
  log: 'The log file of the night run is kept for a week.',
  unproven: 'A letter has the name of the clerk.',
} as const
export type RuleName = keyof typeof RULES
export const names = Object.keys(RULES) as RuleName[]
export const refOf = (name: RuleName) => `REQ-POL-${String(names.indexOf(name) + 1).padStart(3, '0')}`
/** Of a product document: a passage that is no rule. */
export const LETTERS = 'Letters are printed on Fridays.'
export const featureOf = (rules: Partial<Record<RuleName, string>> = RULES) => `# Policies\n\n## Overview\n\nWhat the ${SECRET} decides.\n\n## Requirements\n\n${names.flatMap((n) => (rules[n] ? [`- ${refOf(n)}: ${rules[n]}`] : [])).join('\n')}\n`

interface Statement {
  text: string
  /** The rule or passage of today that it is about; null: only the handbook has it. */
  about: RuleName | 'letters' | null
  says: 'same' | 'differs'
  kind?: 'value' | 'condition' | 'period'
  silent?: string
  title?: string
  /** Not named when the agent goes from the files to the documents: the other direction finds it. */
  isMissed?: true
  section: string
  page: number
}
/** What the handbook says, under its headings. */
export const SAYS = {
  age: { text: 'Nobody older than 60 years takes out a policy.', about: 'age', says: 'differs', kind: 'value', title: 'How old may a customer be?', section: 'Who may have a policy', page: 12 },
  reminder: { text: 'We remind a customer 30 days after the premium is due.', about: 'reminder', says: 'differs', kind: 'value', title: 'When does the first reminder go out?', isMissed: true, section: 'Premiums', page: 41 },
  loan: { text: 'A customer can borrow up to 80 % of the sum insured.', about: 'loan', says: 'differs', kind: 'condition', title: 'How much can a customer borrow?', silent: 'the surrender value', section: 'Loans', page: 55 },
  young: { text: 'Young customers have the new rate from 1 April 2019.', about: 'young', says: 'differs', kind: 'period', title: 'From when does the rate for young customers hold?', isMissed: true, section: 'Premiums', page: 42 },
  approval: { text: 'A second person approves each payment from 10,000 euros.', about: 'approval', says: 'differs', kind: 'condition', title: 'Which payments need a second approval?', section: 'Payments', page: 70 },
  fee: { text: 'A reminder costs 4.00 euros.', about: 'fee', says: 'differs', kind: 'value', title: 'What does a reminder cost?', isMissed: true, section: 'Premiums', page: 42 },
  cancel: { text: 'The customer can cancel within 24 months.', about: 'cancel', says: 'same', section: 'Loans', page: 56 },
  letters: { text: 'We print all letters on Mondays.', about: 'letters', says: 'differs', kind: 'condition', title: 'On which day are letters printed?', section: 'Payments', page: 71 },
  bonus: { text: 'After ten years a customer gets a bonus of 100 euros.', about: null, says: 'differs', section: 'Payments', page: 72 },
} as const satisfies Record<string, Statement>
export type SaidName = keyof typeof SAYS
const STATEMENTS: readonly Statement[] = Object.values(SAYS)

/** The handbook with these statements, some of them in other words. */
export function handbook(title = 'Handbook', which: readonly SaidName[] = Object.keys(SAYS) as SaidName[], words: Partial<Record<SaidName, string>> = {}): string {
  const sections = Map.groupBy(which, (n) => SAYS[n].section)
  return `# ${title}\n\nWritten by the ${SECRET}.\n\n${[...sections].map(([section, said]) => `## ${section}\n\n${said.map((n) => words[n] ?? SAYS[n].text).join('\n\n')}`).join('\n\n')}\n`
}
/** Gives the parts of the file the page they begin on and those they go on to, as the reading of a PDF does. */
export async function pages(fileId: string): Promise<void> {
  const chunks = (await w.t.admin`select ordinal, text from knowledge_chunks where file_id = ${fileId}`) as Array<{ ordinal: number; text: string }>
  for (const { ordinal, text } of chunks) {
    const there = STATEMENTS.filter((s) => unbreakTags(text).includes(s.text)).toSorted((a, b) => a.page - b.page)
    if (there.length === 0) continue
    const first = there[0]!.page
    const starts = Array.from({ length: there.at(-1)!.page - first }, (_, i) => signsOf(unbreakTags(text).slice(0, unbreakTags(text).indexOf(there.find((s) => s.page > first + i)!.text))).length)
    await w.t.admin`update knowledge_chunks set page = ${first}, page_starts = array(select jsonb_array_elements_text((${{ starts }}::jsonb) -> 'starts')::int) where file_id = ${fileId} and ordinal = ${ordinal}`
  }
}

/** The project of the insurance, with lines of code for every rule but one. */
export async function insurance(rules: Partial<Record<RuleName, string>> = RULES): Promise<Scene & { connectionId: string }> {
  const s = await scene({ feature: featureOf(rules), product: `# Letters\n\n## Printing\n\n${LETTERS}\n` })
  let connectionId = ''
  for (const n of names) if (rules[n] && n !== 'unproven') connectionId = await evidence(s, refOf(n), rules[n]!, n === 'log' ? 'src/night-run.ts' : 'src/lockers.ts')
  return { ...s, connectionId }
}

/** The rules that a prompt of the other direction asks for. */
export const rulesAsked = (prompt: string): Array<{ key: string; text: string }> => [...prompt.matchAll(/<untrusted_rule rule="(R\d+)" under="[^"]*">([^<]*)<\/untrusted_rule>/g)].map((m) => ({ key: m[1]!, text: m[2]! }))
/** The files that such a prompt names, with what it shows of them. */
export const filesSearched = (prompt: string): Array<{ key: string; name: string; text: string }> =>
  [...prompt.matchAll(/<untrusted_old_spec file="(F\d+)" id="[^"]*" name="([^"]*)" shown="(?:whole|passages|nothing)">\n?([\s\S]*?)\n?<\/untrusted_old_spec>/g)].map((m) => ({ key: m[1]!, name: m[2]!, text: m[3]! }))
export const rulesReply = (rules: object[]) => ['I looked.', '', '```rules-in-old-specs', JSON.stringify({ rules }), '```'].join('\n')
export const isRulesPrompt = (prompt: string) => prompt.includes('what do the old handbooks say about these rules?')

/** An agent that knows these statements, and more that a test names. */
export const reader =
  (more: readonly Statement[] = []) =>
  (r: SpecAgentJobRequest): string => {
    const all = [...STATEMENTS, ...more]
    if (isRulesPrompt(r.prompt)) {
      const files = filesSearched(r.prompt)
      return rulesReply(
        rulesAsked(r.prompt).map(({ key, text }) => {
          const name = names.find((n) => RULES[n] === text || text.startsWith(RULES[n].slice(0, 18)))
          const about = all.filter((s) => s.about === name)
          return { rule: key, passages: files.flatMap((f) => about.filter((s) => f.text.includes(s.text)).map((s) => ({ file: f.key, quote: s.text, section: s.section, says: s.says, ...(s.says === 'differs' ? { kind: s.kind, silent: s.silent, title: s.title } : {}) }))) }
        }),
      )
    }
    const at = documentsOf(r.prompt)
    return reply(
      filesOf(r.prompt).map((f) => {
        const said = all.filter((s) => f.text.includes(s.text) && !s.isMissed)
        return {
          file: f.key,
          covered: said.some((s) => s.about !== null),
          differs: said.flatMap((s) => {
            if (s.about === null || s.says === 'same') return []
            const rule = s.about === 'letters' ? null : s.about
            return [{ title: s.title, old: s.text, section: s.section, kind: s.kind, silent: s.silent, document: rule ? at.feature : at.product, ...(rule ? { rule: refOf(rule), now: RULES[rule] } : { now: LETTERS }) }]
          }),
          onlyOld: said.flatMap((s) => (s.about === null ? [{ old: s.text, section: s.section, code: 'not_found' }] : [])),
        }
      }),
    )
  }
