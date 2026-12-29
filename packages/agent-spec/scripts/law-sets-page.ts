/**
 * Writes the tables of docs/agents/rules-for-laws.md from the ready sets of rules (`src/content-rules/sets`) and their words in the text files of Studio:
 *
 *   bun packages/agent-spec/scripts/law-sets-page.ts           # write the page
 *   bun packages/agent-spec/scripts/law-sets-page.ts --check   # exit 1 when the page is old
 *
 * Between `<!-- set: gdpr -->` and `<!-- end -->` stands every rule of that set, and between `<!-- proofs -->` and `<!-- end -->` every kind of proof.
 * Write everything else by hand.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GONE_WITH_RUNS, isLawSetId, LAW_SET_IDS, LAW_SETS, type LawRule, type LawSetId, PROOF_IDS, PROOFS } from '../src/content-rules/index.ts'

const root = resolve(import.meta.dir, '../../..')
const page = join(root, 'docs/agents/rules-for-laws.md')
const texts = JSON.parse(readFileSync(join(root, 'packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
const said = (key: string): string => {
  const text = texts[`studio.contentRules.sets.${key}`]
  if (text === undefined) throw new Error(`There is no text studio.contentRules.sets.${key}`)
  return text
}
const inTable = (text: string) => text.replaceAll('|', '\\|').replaceAll('<', '&lt;').replaceAll('*', '\\*').replace(/\s+/g, ' ')

const HELD: Record<LawRule['held']['by'], string> = {
  texts: 'The content rules that it adds', program: 'The program, always', person: 'A person answers', days: 'Each area says for how many days its record stays', groups: 'The tests of each project',
}
function ofSet(id: LawSetId): string {
  const rows = LAW_SETS.find((set) => set.id === id)!.rules.map((rule) => {
    const { place, url, held, proof } = rule
    const of = (what: string) => said(`of.${id}.${rule.id}.${what}`)
    return `| **${inTable(of('title'))}** ([${inTable(place)}](${url})) | ${inTable(of('here'))}${held.by === 'person' || held.by === 'groups' ? ` *${inTable(of('ask'))}*` : ''} | ${HELD[held.by]} | ${proof.map((kind) => inTable(said(`proof.${kind}`))).join(', ') || 'None: nothing happens in a Runtime for it'} |`
  })
  return ['| Rule | What is there for it | Who holds it | Proof in the record |', '| --- | --- | --- | --- |', ...rows].join('\n')
}
const ofProofs = () => [
  '| Proof | Events of the record | When the time of the record is over |', '| --- | --- | --- |',
  ...PROOF_IDS.map((kind) => `| ${inTable(said(`proof.${kind}`))} | ${PROOFS[kind].map((type) => `\`${type}\``).join(', ') || 'The [signed lists](record.md) themselves'} | ${GONE_WITH_RUNS.has(kind) ? 'Deleted with the run' : 'Stays'} |`),
].join('\n')

export const readPage = (): string => readFileSync(page, 'utf8')
/** Which sets have their table on the page, in the order in which they stand there. */
export const SETS_ON_PAGE = (text: string): string[] => [...text.matchAll(/<!-- set: ([a-z-]+) -->/g)].map(([, id]) => id!)
export function writtenPage(text: string): string {
  return text.replace(/<!-- (?:set: ([a-z-]+)|proofs) -->\n[\s\S]*?<!-- end -->/g, (whole, id: string | undefined) => {
    if (id !== undefined && !isLawSetId(id)) throw new Error(`There is no set "${id}". There are: ${LAW_SET_IDS.join(', ')}`)
    return `${whole.slice(0, whole.indexOf('\n'))}\n${id === undefined ? ofProofs() : ofSet(id)}\n<!-- end -->`
  })
}

if (import.meta.main) {
  const now = readPage()
  const right = writtenPage(now)
  if (process.argv.includes('--check')) {
    if (now !== right) {
      console.error('docs/agents/rules-for-laws.md is old. Run: bun packages/agent-spec/scripts/law-sets-page.ts')
      process.exit(1)
    }
  } else if (now !== right) writeFileSync(page, right)
}
