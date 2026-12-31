/**
 * The table of the 63 lines (docs/agents/plans/63-gaps.md, END-5 #2215) says of each gap of the plan #2112 where it is closed, and the next look goes along it. So every
 * page, test and guide page that it names has to be there, a picture may not move, and a line that is not "complete" has to say what is missing and who does it.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { matchStudioRoute } from '../../apps/web/src/studio/paths.ts'

const ROOT = join(import.meta.dir, '../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const page = read('docs/agents/plans/63-gaps.md')

const COLUMNS = ['#', 'Line', 'Where it is', 'Picture', 'Test', 'Guide', 'With a real account', 'Says']
const cellsOf = (line: string) => line.slice(1, -1).split(' | ').map((cell) => cell.trim())
const lines = page.slice(0, page.indexOf('## The plan before this one')).split('\n').filter((line) => /^\| \d+ \|/.test(line)).map((line) => {
  const cells = cellsOf(line)
  const [number, name, where, picture, tests, guide, account, says] = cells as [string, string, string, string, string, string, string, string]
  return { cells, number: Number(number), name, where, picture, tests, guide, account, says }
})
/** What stands under "The plan before this one": the number of an old line, what it was, and the lines here that have the rest of it. */
const before = page.slice(page.indexOf('## The plan before this one')).split('\n').filter((line) => /^\| \d+ \|/.test(line)).map(cellsOf)
const inCode = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map(([, one]) => one!)
const linksIn = (cell: string) => [...cell.matchAll(/\]\(([^)]+)\)/g)].map(([, one]) => one!)

const idsIn = (path: string, form: RegExp) => new Set([...read(path).matchAll(form)].map(([, id]) => id!))
const ofConsole = idsIn('apps/agent-console/src/pages/index.ts', /\bpath: '([^']+)'/g)
const ofSettings = idsIn('apps/web/src/settings/pages/index.ts', /registerOrgSettingsPage\(\{ id: '([^']+)'/g)
const AN_ID = '01900000-0000-7000-8000-000000000001'
/** `Console connections/ready/jira`, `Employees work`, `Studio projects/:project/git`, `Settings audit`: whether somebody finds a page there. */
function isPage(address: string): boolean {
  const [, where, path] = /^(Console|Employees|Studio|Settings) ([\w/:.?=-]+)$/.exec(address) ?? []
  // the front of the Console for whoever works with agents: no area stands in its address
  if (where === 'Employees') return path === 'work'
  if (where === 'Console') return ofConsole.has(path!.split(/[/?]/)[0]!)
  if (where === 'Settings') return ofSettings.has(path!)
  return where === 'Studio' && matchStudioRoute(path!.replaceAll(/:(?:project|design|agent)\b/g, AN_ID)).page !== 'notFound'
}

describe('the 63 lines of the plan', () => {
  test('stand there once each, in order, with every column', () => {
    expect(cellsOf(page.split('\n').find((line) => line.startsWith('| # |'))!)).toEqual(COLUMNS)
    expect(lines.map(({ number }) => number)).toEqual(Array.from({ length: 63 }, (_, i) => i + 1))
    expect(lines.filter(({ cells }) => cells.length !== COLUMNS.length || cells.includes('')).map(({ number }) => number)).toEqual([])
    expect(new Set(lines.map(({ name }) => name)).size).toBe(63)
  })
  test.each(lines.map((line) => [`${line.number} ${line.name}`, line] as const))('%s: its pages, tests and guide pages are there, and its picture does not move', (_, { where, picture, tests, guide, says }) => {
    const addresses = inCode(where)
    expect(addresses.length).toBeGreaterThan(0)
    // the registries of the libraries are no page of the product
    expect(addresses.filter((one) => !isPage(one) && !existsSync(join(ROOT, one)))).toEqual([])
    // nobody has done it in the running product yet: what belongs to it may still be missing here
    const isOpen = says === 'to look at'
    for (const address of linksIn(picture)) expect(address).toMatch(/^https:\/\/raw\.githubusercontent\.com\/Nexgile-Technologies-Pvt-Ltd\/Nexgile_OpenCode\/[0-9a-f]{40}\/[\w./-]+\.(?:webp|png)$/)
    expect(isOpen || linksIn(picture).length > 0).toBe(true)
    const files = linksIn(tests)
    expect(isOpen || files.length > 0).toBe(true)
    for (const file of files) expect(file).toMatch(/\.(?:test|integration|e2e)\.tsx?$/)
    const guides = linksIn(guide)
    expect(isOpen || guides.length > 0).toBe(true)
    expect([...files, ...guides].filter((file) => !existsSync(join(ROOT, 'docs/agents/plans', file)))).toEqual([])
    // "missing: save as Word (#1234)": nothing is left open without a number
    if (says !== 'complete' && !isOpen) expect(says).toMatch(/^(?:missing|needs the owner): .+ \(#\d+\)$/)
  })
  test('the numbers above the table are those of its lines', () => {
    const [, complete, missing, owner, open] = /complete (\d+), something is missing (\d+), needs the owner (\d+), to look at (\d+)/.exec(page) ?? []
    const count = (begins: string) => lines.filter(({ says }) => says.startsWith(begins)).length
    expect([complete, missing, owner, open].map(Number)).toEqual([count('complete'), count('missing'), count('needs the owner'), count('to look at')])
  })
  test('an old line has the rest of it in lines that are here, and none of them belongs to two', () => {
    const numbers = before.map(([number]) => Number(number))
    expect(numbers).toEqual([...new Set(numbers)].sort((a, b) => a - b))
    expect(numbers.filter((number) => number < 1 || number > 89)).toEqual([])
    expect(page).toContain(`asked more of ${numbers.length} of them`)
    const rest = before.flatMap(([, , here]) => here!.split(', ').map(Number))
    expect(rest.filter((number) => !lines.some((line) => line.number === number))).toEqual([])
    expect(new Set(rest).size).toBe(rest.length)
  })
})
