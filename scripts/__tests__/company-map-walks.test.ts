/**
 * The card "The walk through everything" on the first page of the company map (PRV-6, #2481) says that six walks are done. It may say so only of walks that are tests, that are all run, and that
 * docs/cloud/walks.md describes.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { WALKS } from '../../apps/web/src/company-map/walks'

const ROOT = join(import.meta.dir, '../..')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const words = JSON.parse(read('packages/shared/src/i18n/locales/en.json')) as Record<string, string>
/** The walks that the page has and the card does not: a whole part of the map in the browser, and what comes in between. */
const NOT_ON_THE_CARD = { rows: ['The agent drafts, people decide'], inTheLoop: ['drafts', 'corners'] }
const section = read('docs/cloud/walks.md').split('\n## The company map\n')[1]!.split('\n## ')[0]!

test('each walk of the card has its tests, and none of them is left out', () => {
  const wrong = WALKS.flatMap(({ id, tests }) => tests.flatMap((path) => {
    if (!existsSync(join(ROOT, path))) return [`${id}: ${path} is not there`]
    // a staging run may not change a switch, and that is the only reason that counts
    const text = read(path).replaceAll(/\btest\.skip\(!!STAGING_DIR\(\), /g, '(')
    return [...(/\b(test|describe)(\.\w+)*\.(skip|todo|fixme|only|failing)\b/.test(text) ? [`${id}: ${path} leaves something out`] : []), ...(/\btest\(/.test(text) ? [] : [`${id}: ${path} tests nothing`])]
  }))
  expect(wrong).toEqual([])
})

test('the page of the walks has the same ones, in the same order, and the command of each', () => {
  const rows = [...section.matchAll(/^\| ([^|]+) \| [^|]+ \| [^|]+ \|$/gm)].map(([, title]) => title!).filter((title) => title !== 'Walk' && !title.startsWith('---'))
  expect(rows.filter((row) => NOT_ON_THE_CARD.rows.includes(row))).toEqual(NOT_ON_THE_CARD.rows)
  const onTheCard = rows.filter((row) => !NOT_ON_THE_CARD.rows.includes(row))
  expect(onTheCard).toEqual(['From nothing to the first answer', 'The same question in every place', 'Turnover gets another meaning', 'Something breaks', 'Somebody without rights', 'A customer\'s own house'])
  expect(WALKS).toHaveLength(onTheCard.length)
  for (const { tests: [first] } of WALKS) {
    const walk = /company-map-walk-(.+)\.e2e\.ts$/.exec(first)?.[1]
    expect(section).toContain(walk === undefined ? first.startsWith('scripts/') ? first : 'scripts/company-map/own-house.ts' : walk)
  }
  const inTheLoop = /^for walk in (.+); do$/m.exec(section)![1]!.split(' ')
  expect(inTheLoop.filter((walk) => NOT_ON_THE_CARD.inTheLoop.includes(walk))).toEqual(NOT_ON_THE_CARD.inTheLoop)
  for (const walk of inTheLoop) expect(existsSync(join(ROOT, `apps/web/e2e/company-map-walk-${walk}.e2e.ts`)), walk).toBe(true)
  expect(inTheLoop.filter((walk) => !NOT_ON_THE_CARD.inTheLoop.includes(walk))).toEqual(WALKS.flatMap(({ tests: [first] }) => /company-map-walk-(.+)\.e2e\.ts$/.exec(first)?.[1] ?? []))
})

test('the walk of the same question says only places where one of its tests asks, and how many they are', () => {
  const inside = /\[\.\.\.got\.keys\(\)\]\)\.toEqual\(\[((?:'[A-Za-z ]+'(?:, )?)+)\]\)/.exec(read('scripts/company-map/__tests__/places.integration.ts'))![1]!.split(', ').map((name) => name.slice(1, -1))
  const inBrowser = [...read('apps/web/e2e/walks/places.ts').matchAll(/^  (?:'([^']+)'|(\w+)): async \(/gm)].map(([, quoted, plain]) => quoted ?? plain!)
  expect(inside).toEqual(['Ask', 'Cowork', 'MCP', 'API', 'Desktop app', 'Terminal', 'Kept answer', 'Specs', 'Slack', 'Runtime', 'Teams'])
  expect(inBrowser).toEqual(['Ask', 'A chat of Cowork', 'Slack', 'Specs', 'The API', 'Another AI tool'])
  const SAID: Record<string, string> = { 'A chat of Cowork': 'Cowork', 'The API': 'API', 'Another AI tool': 'MCP', Runtime: 'your own agents' }
  const places = [...new Set([...inside, ...inBrowser].map((name) => SAID[name] ?? name))]
  // the card is short: these four are asked as well, and it does not say so
  const said = places.filter((name) => !['Desktop app', 'Terminal', 'Kept answer', 'Teams'].includes(name))
  expect(said).toHaveLength(7)
  expect(words['companyMap.walks.places.title']).toBe('The same question in seven places')
  for (const name of places) expect(words['companyMap.walks.places.ends']!.includes(name), name).toBe(said.includes(name))
})

test('the house of the sixth walk runs the tests that the card stands for', () => {
  const house = WALKS.find(({ id }) => id === 'house')!
  for (const path of house.tests) expect(read('scripts/company-map/own-house.ts')).toContain(`'${path}'`)
})
