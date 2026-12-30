/**
 * Writes the tables of docs/agents/rules-for-laws.md and docs/agents/points-of-standards.md from the ready sets of rules (`src/content-rules/sets`) and
 * their words in the text files of Studio:
 *
 *   bun packages/agent-spec/scripts/law-sets-page.ts           # write the page
 *   bun packages/agent-spec/scripts/law-sets-page.ts --check   # exit 1 when a page is old
 *
 * Between `<!-- set: gdpr -->` and `<!-- end -->` stands every rule of that set, between `<!-- proofs -->` and `<!-- end -->` every kind of proof, between
 * `<!-- facts -->` and `<!-- end -->` every number that a Runtime tells, and between `<!-- points: soc2 -->` and `<!-- end -->` every point of a standard.
 * Write everything else by hand.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  AREA_FACT_IDS, AREA_FACTS, findLawSet, GONE_WITH_RUNS, isLawSetId, LAW_SET_IDS, type LawRule, type LawSetId, POINT_LISTS, type PointList, pointsOfSet, PROOF_IDS, PROOFS, wordsOfPoint, wordsOfRule,
} from '../src/content-rules/index.ts'

const root = resolve(import.meta.dir, '../../..')
export const LAW_PAGES = ['docs/agents/rules-for-laws.md', 'docs/agents/points-of-standards.md'] as const
export type LawPage = (typeof LAW_PAGES)[number]
const texts = JSON.parse(readFileSync(join(root, 'packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
const text = (key: string): string => {
  const found = texts[key]
  if (found === undefined) throw new Error(`There is no text ${key}`)
  return found
}
const said = (key: string): string => text(`studio.contentRules.sets.${key}`)
const inTable = (words: string) => words.replaceAll('|', '\\|').replaceAll('<', '&lt;').replaceAll('*', '\\*').replace(/\s+/g, ' ')

const HELD: Record<LawRule['held']['by'], string> = {
  texts: 'The content rules that it adds', program: 'The program, always', person: 'A person answers', days: 'Each area says for how many days its record stays', fact: 'A setting, the people or the keys of each area', groups: 'The tests of each project',
}
function ofSet(id: LawSetId): string {
  const rows = findLawSet(id).rules.map((rule) => {
    const { place, url, held, proof } = rule
    const of = (what: 'title' | 'here' | 'ask') => text(wordsOfRule(id, rule, what))
    return `| **${inTable(of('title'))}** ([${inTable(place)}](${url})) | ${inTable(of('here'))}${held.by === 'person' || held.by === 'groups' ? ` *${inTable(of('ask'))}*` : ''} | ${HELD[held.by]} | ${proof.map((kind) => inTable(said(`proof.${kind}`))).join(', ') || 'None: nothing happens in a Runtime for it'} |`
  })
  return ['| Rule | What is there for it | Who holds it | Proof in the record |', '| --- | --- | --- | --- |', ...rows].join('\n')
}
const ofProofs = () => [
  '| Proof | Events of the record | When the time of the record is over |', '| --- | --- | --- |',
  ...PROOF_IDS.map((kind) => `| ${inTable(said(`proof.${kind}`))} | ${PROOFS[kind].map((type) => `\`${type}\``).join(', ') || (kind === 'lists' ? 'The [signed lists](record.md) themselves' : 'None: the list of who signed in when')} | ${GONE_WITH_RUNS.has(kind) ? 'Deleted with the run' : 'Stays'} |`),
].join('\n')

/** The settings file, a page of the Console, or the machine. */
function repairedIn(where: (typeof AREA_FACTS)[keyof typeof AREA_FACTS]): string {
  if ('file' in where) return `The settings file: ${where.file.split(', ').map((field) => `\`${inTable(field)}\``).join(', ')}`
  return 'page' in where ? `The Console: \`${where.page}\`` : 'The machine'
}
const ofFacts = () => [
  '| Number | What a rule asks for | Where somebody repairs it |', '| --- | --- | --- |',
  ...AREA_FACT_IDS.map((fact) => `| \`${fact}\` | ${inTable(said(`facts.${fact}.about`))} | ${repairedIn(AREA_FACTS[fact])} |`),
].join('\n')

const LISTS: Record<PointList, string> = { product: 'Held by the product', to_set: 'To be set', yours: 'To be done by you', not_touched: 'Not touched' }
function ofPoints(id: LawSetId): string {
  const [set, points] = [findLawSet(id), pointsOfSet(findLawSet(id))]
  const titleOf = (rule: string) => inTable(text(wordsOfRule(id, set.rules.find((one) => one.id === rule)!, 'title')))
  return [
    `${points.length} points: ${POINT_LISTS.map((list) => `${points.filter((point) => point.list === list).length} ${LISTS[list].toLowerCase()}`).join(', ')}.`, '',
    '| Point | In our words | List | Rules |', '| --- | --- | --- | --- |',
    ...points.map(({ id: point, list, rules }) => `| ${point} | ${inTable(text(wordsOfPoint(id, point)))} | ${LISTS[list]} | ${rules.map(titleOf).join('; ')} |`),
  ].join('\n')
}

export const readPage = (page: LawPage = LAW_PAGES[0]): string => readFileSync(join(root, page), 'utf8')
/** Which sets have their table on the page, in the order in which they stand there. */
export const SETS_ON_PAGE = (page: string, what: 'set' | 'points' = 'set'): string[] => [...page.matchAll(/<!-- (set|points): ([0-9a-z-]+) -->/g)].filter(([, kind]) => kind === what).map(([, , id]) => id!)
export function writtenPage(page: string): string {
  return page.replace(/<!-- (?:(set|points): ([0-9a-z-]+)|proofs|facts) -->\n[\s\S]*?<!-- end -->/g, (whole, what: 'set' | 'points' | undefined, id: string | undefined) => {
    if (id !== undefined && !isLawSetId(id)) throw new Error(`There is no set "${id}". There are: ${LAW_SET_IDS.join(', ')}`)
    const head = whole.slice(0, whole.indexOf('\n'))
    return `${head}\n${what === 'set' ? ofSet(id as LawSetId) : what === 'points' ? ofPoints(id as LawSetId) : head.includes('facts') ? ofFacts() : ofProofs()}\n<!-- end -->`
  })
}

if (import.meta.main) {
  for (const page of LAW_PAGES) {
    const now = readPage(page)
    const right = writtenPage(now)
    if (now === right) continue
    if (process.argv.includes('--check')) {
      console.error(`${page} is old. Run: bun packages/agent-spec/scripts/law-sets-page.ts`)
      process.exit(1)
    }
    writeFileSync(join(root, page), right)
  }
}
