/** The one page for whoever decides (END-5, #2215): docs/agents/what-is-there.md. Each number on it is counted out of the program here, so it does not get old in silence. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LAW_SETS } from '../../packages/agent-spec/src/content-rules/sets/index.ts'
import { AREA_PARTS, type AreaPart, GROUP_FROM_START, ON_FROM_THE_START, PART_FROM_START, STUDIO_GROUPS } from '../../packages/agent-spec/src/parts/index.ts'
import { READY_JUDGES } from '../../packages/agent-spec/src/schema/judges.ts'
import { READY_SKILLS } from '../../packages/agent-spec/src/skills/ready/index.ts'

const read = (path: string): string => readFileSync(join(import.meta.dir, '../..', path), 'utf8')
const page = read('docs/agents/what-is-there.md')
/** What was tried how: `bun run connection:prove` writes it. */
const tried = JSON.parse(read('packages/agent-runtime/src/proof/tried.json')) as Array<{ kind: 'database' | 'index' | 'model' | 'cloud-check'; with: 'made_up' | 'program' | 'real_account' }>
const triedAs = (kind: string, way: string): number => tried.filter((one) => one.kind === kind && one.with === way).length
/** A line of a table by how it begins, as its numbers. */
const numbersOf = (begins: string): number[] => [...(page.split('\n').find((line) => line.startsWith(`| ${begins}`)) ?? '').matchAll(/\| (\d+) (?=\|)/g)].map(([, number]) => Number(number))

test('the systems, their actions and their starts are those of the catalogue', () => {
  const [, systems, actions, starts] = /^(\d+) systems with (\d+) actions, .* and (\d+) starts\.$/m.exec(read('docs/agents/ready-connections.md'))!
  expect(page).toContain(`[${systems} systems](ready-connections.md) with ${actions} actions and ${starts} starts`)
  const real = read('docs/agents/ready-connections.md').split('\n').filter((line) => /^\| \[.*\| The real system, /.test(line)).map((line) => /^\| \[([^\]]+)/.exec(line)![1]!)
  // whoever tries one with an account changes the line, and with it this page
  expect(page).toContain(`| ${real.join(' and ')}, and skills`)
  expect(page).toContain(`The other ${Number(systems) - real.length} systems that stand ready`)
})

test('the sets for laws, the judges and the skills are as many as there are', () => {
  expect(page).toContain(`[${LAW_SETS.length} ready sets for laws and standards]`)
  expect(page).toContain(`[${READY_JUDGES.length} ready judges]`)
  expect(page).toContain(`[skills](skills.md) with ${READY_SKILLS.length} ready ones`)
})

test('why something is off: each part and each group stands in one of the four lines', () => {
  const [parts, groups] = [Object.values(PART_FROM_START), Object.values(GROUP_FROM_START)]
  const both = (is: (one: (typeof parts)[number] | (typeof groups)[number]) => boolean): number[] => [parts.filter(is).length, groups.filter(is).length]
  const first = (what: string) => both((one) => typeof one !== 'number' && one.first === what)
  const ready = both((one) => typeof one === 'number')
  expect([numbersOf('Nothing is missing'), numbersOf('The customer decides'), numbersOf('Something has to be set up'), numbersOf('Nobody has tried it')]).toEqual([ready, first('decide'), first('set_up'), first('try')])
  expect(page).toContain(`each of the ${parts.length} parts of an area`)
  expect(page).toContain(`each of the ${groups.length} groups of Studio`)
  expect(page).toContain(`${ready[0]} parts and ${ready[1]} groups for every new customer`)
  // when a step is turned on, the page has to say so
  expect({ step: ON_FROM_THE_START[1], saysNothing: page.includes('A new area and a new organisation begin with nothing.') }).toEqual({ step: null, saysNothing: true })
})

test('how it was tried: as many databases and stores as the table of the checks has, there and in the list of the parts', () => {
  expect(page).toContain(`${triedAs('database', 'program')} databases, ${triedAs('index', 'program')} stores for a search`)
  expect(page).toContain(`${triedAs('database', 'made_up')} databases and ${triedAs('index', 'made_up')} stores in a cloud`)
  const { how } = (AREA_PARTS.outside_index as AreaPart).tried
  for (const text of [how.en, how.de]) expect(text.match(/\d+/g)!.map(Number)).toEqual([triedAs('index', 'program'), triedAs('index', 'made_up')])
})

test('only what a real account has seen is said to be tried with one', () => {
  expect(tried.filter((one) => one.with === 'real_account')).toEqual([])
  expect(page).toContain('only the models of one vendor were tried with a real account so far')
  // of the parts and groups that say so, each one asks a model
  for (const { tried: { with: way, how } } of [...Object.values(AREA_PARTS), ...Object.values(STUDIO_GROUPS)]) if (way === 'account') expect(typeof how === 'string' ? how : how.en).toMatch(/models?\b/)
})
