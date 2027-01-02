/**
 * Writes the tables of the new parts from the one list of them (`src/parts`): the parts of an area into docs/agents/runtime.md, and the groups of Studio into
 * docs/agents/new-parts.md. So the guide, the Console and Studio say the same of each part. The same for what was measured with every part on
 * (`src/parts/measured.ts`): the tests into docs/agents/new-parts.md, and the cost into docs/agents/sizing.md.
 *
 *   bun packages/agent-spec/scripts/parts-page.ts           # write the pages
 *   bun packages/agent-spec/scripts/parts-page.ts --check   # exit 1 when a page is old
 *
 * Between `<!-- parts -->` and `<!-- end -->` stands every part, between `<!-- groups -->` and `<!-- end -->` every group, and the same with `tests` and `cost`.
 * Write everything else by hand.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { AREA_PART_NAMES, AREA_PARTS, type AreaPart, type AreaPartName, type Before, COST_LINES, COST_OF_ALL_PARTS, type CostLine, GROUP_FROM_START, type NeedKind, ON_FROM_THE_START, PART_FROM_START, type PartNeed, type StartStep, STUDIO_GROUPS, type StudioGroup, TEST_SUITES, type TestCounts, TESTS_IN_BOTH_MODES, type TestSuite, type Tried } from '../src/parts/index.ts'
import type { StudioPartsGroup } from '../src/new-parts/index.ts'

const root = resolve(import.meta.dir, '../../..')
export const PARTS_PAGES = ['docs/agents/runtime.md', 'docs/agents/new-parts.md', 'docs/agents/sizing.md'] as const

const TRIED: Record<Tried['with'], string> = { account: 'Real account', program: 'Real program', made_up: 'Made-up service' }
const NEEDS: Record<Exclude<NeedKind, 'model'>, string> = {
  box: '[sealed box](sealed-box.md)', browser_box: '[sealed box](sealed-box.md) with a browser', computer_box: '[sealed box](computer.md) that stays open', workbench_box: '[sealed box](workbench.md#install-it) with a shell', studio: '[connection with Studio](connect-studio.md)', mail: 'mail server', office: '[service for old Office files](files.md#files-of-old-office-programs)',
  closed_process: '[closed process](questions-across.md#in-a-runtime), which comes with the Runtime,',
}
const inTable = (text: string): string => text.replaceAll('|', '\\|').replaceAll('<', '&lt;').replace(/\s+/g, ' ')
const tried = ({ with: how, on }: Tried | StudioGroup['tried']): string => `${TRIED[how]}, ${on}`
const needOf = (need: PartNeed): string => `${need.must ? 'A' : 'Better with a'} ${need.kind === 'model' ? `[model](models.md) for ${need.roles.map((role) => `\`${role}\``).join(' or ')}` : NEEDS[need.kind]} ${need.why.en}`

const FIRST: Record<Before<unknown>['first'], string> = { decide: 'After a decision', set_up: 'After it is set up', try: 'After a try' }
/** `Since 9.4.0`, `Prepared, step 1`, or what comes before it. */
function fromStart(start: StartStep | Before<string>): string {
  if (typeof start === 'object') return `${FIRST[start.first]}: ${start.what}`
  const release = ON_FROM_THE_START[start]
  return release === null ? `Prepared, step ${start}` : `Since ${release}`
}
const ofPart = (name: AreaPartName): StartStep | Before<string> => {
  const start = PART_FROM_START[name]
  return typeof start === 'object' ? { first: start.first, what: start.what.en } : start
}

const partRow = (name: AreaPartName, { title, does, under = [], needs = [], leaves, tried: proof, guide }: AreaPart): string =>
  `| \`${name}\` | **[${inTable(title.en)}](${guide}.md)**. ${inTable(does.en)} | ${[...under.map((one) => `\`${one}\``), ...needs.map(needOf)].map(inTable).join('. ') || 'Nothing'} | ${inTable(leaves?.what.en ?? 'Nothing')} | ${tried(proof)}. ${inTable(proof.how.en)} | ${inTable(fromStart(ofPart(name)))} |`
const ofParts = (): string => ['| Name | What it is | What it needs | What can leave your network | How it was tried | On from the start |', '| --- | --- | --- | --- | --- | --- |', ...AREA_PART_NAMES.map((name) => partRow(name, AREA_PARTS[name]))].join('\n')

const groupRow = ([name, { title, does, needs, leaves, tried: proof, guide }]: [StudioPartsGroup, StudioGroup]): string => `| \`${name}\` | **[${inTable(title)}](${guide}.md)**. ${inTable(does)} | ${inTable(needs ?? 'Nothing')} | ${inTable(leaves ?? 'Nothing more')} | ${tried(proof)}. ${inTable(proof.how)} | ${inTable(fromStart(GROUP_FROM_START[name]))} |`
const ofGroups = (): string => ['| Group | What people get | What it needs | What can leave your network | How it was tried | On from the start |', '| --- | --- | --- | --- | --- | --- |', ...(Object.entries(STUDIO_GROUPS) as Array<[StudioPartsGroup, StudioGroup]>).map(groupRow)].join('\n')

const SUITES: Record<TestSuite, string> = { runtime: 'Runtime, integration', console: 'Console, in a browser', studio: 'Studio, in a browser', packages: 'Packages' }
const counted = ({ green, red }: TestCounts): string => `${green.toLocaleString('en-US')} green${red === 0 ? '' : `, ${red.toLocaleString('en-US')} red`}`
const ofTests = (): string => [`| Tests, on ${TESTS_IN_BOTH_MODES.on} | As each test has them | Every part on |`, '| --- | --- | --- |', ...TEST_SUITES.map((suite) => `| ${SUITES[suite]} | ${counted(TESTS_IN_BOTH_MODES.suites[suite].none)} | ${counted(TESTS_IN_BOTH_MODES.suites[suite].all)} |`)].join('\n')

const COSTS: Record<CostLine, [string, unit: string]> = { memory: ['Memory of one copy at rest', ' MiB'], start: ['Start until it is ready', ' s'], connections: ['Connections to the database', ''], queries: ['Questions to the database in a quiet hour', ''], overview: ['Overview of the Console, 95 of 100 opens', ' s'] }
const ofCost = (): string => [`| Measured on ${COST_OF_ALL_PARTS.on} | No new part | Every part on | Allowed |`, '| --- | --- | --- | --- |', ...COST_LINES.map((line) => {
  const { none, all, allowed } = COST_OF_ALL_PARTS.lines[line]
  return `| ${COSTS[line][0]} | ${[none, all, allowed].map((one) => `${one.toLocaleString('en-US')}${COSTS[line][1]}`).join(' | ')} |`
})].join('\n')

const WRITTEN = { parts: ofParts, groups: ofGroups, tests: ofTests, cost: ofCost } as const

export const readPage = (page: string): string => readFileSync(join(root, page), 'utf8')
export function writtenPage(text: string): string {
  return text.replace(/<!-- (parts|groups|tests|cost) -->\n[\s\S]*?<!-- end -->/g, (_, which: keyof typeof WRITTEN) => `<!-- ${which} -->\n${WRITTEN[which]()}\n<!-- end -->`)
}

if (import.meta.main) {
  const old = PARTS_PAGES.filter((page) => {
    const now = readPage(page)
    const right = writtenPage(now)
    if (now !== right && !process.argv.includes('--check')) writeFileSync(join(root, page), right)
    return now !== right
  })
  if (process.argv.includes('--check') && old.length > 0) {
    console.error(`${old.join(' and ')} ${old.length > 1 ? 'are' : 'is'} old. Run: bun packages/agent-spec/scripts/parts-page.ts`)
    process.exit(1)
  }
}
