/** What the switch NEXGILE_E2E_STANDS_OUT finds on a page (support/stands-out.ts), on one of its own: each fault once, and nothing where a page does right. */
import { existsSync, readFileSync } from 'node:fs'
import type { Browser } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { type StandsOut, withStandsOut } from './support/stands-out.ts'

const card = (inside: string, style = '') => `<section data-card style="width: 200px; margin: 20px; border: 1px solid black; ${style}">${inside}</section>`
const FAULTY = [
  card('<input data-wide aria-label="Find a role" style="width: 256px">'),
  card('<p style="white-space: nowrap; margin: 0">A text that is much longer than its box</p>'),
  card('<button data-one style="width: 90px">One</button><button data-two style="width: 90px; margin-left: -40px">Two</button>'),
]
const RIGHT = [
  card('<input aria-label="as wide as the box" style="width: 100%; box-sizing: border-box">'),
  card('<input aria-label="in a box that scrolls" style="width: 400px">', 'overflow-x: auto'),
  card('<button style="position: absolute; left: 400px">floats</button>'),
  card('<span style="display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">A text that is cut with three points at its end, as it should be</span>'),
  '<input aria-label="without a box" style="width: 600px">',
  card('<div style="height: 30px; overflow-y: auto"><div style="height: 20px"></div><button style="display: block; height: 40px">scrolled away in part</button></div><button>at the foot</button>'),
  card('<button style="width: 90px">below</button><div style="position: absolute; margin-top: -20px; border: 1px solid black"><button style="width: 90px">a message over the page</button></div>'),
]

test('what stands out over its box is found once for each width, and nothing else', async ({ browser }) => {
  const log = test.info().outputPath('out.jsonl')
  const looking = withStandsOut({ newContext: (options) => browser.newContext(options) } as Browser, log)
  const context = await looking.newContext({ viewport: { width: 800, height: 900 } })
  const page = await context.newPage()
  await page.route('http://made-up.test/**', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><body style="font: 14px sans-serif">${[...FAULTY, ...RIGHT].join('')}</body>` }))
  await page.goto('http://made-up.test/cards')
  const found = (): StandsOut[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as StandsOut) : [])
  const short = () => found().map(({ kind, what, width }) => `${width} ${kind} ${what}`).sort()
  const faults = (width: number) => [`${width} on button[data-one] "One"`, `${width} over input[data-wide] "Find a role"`, `${width} text p "A text that is much longer than its box"`]
  await expect.poll(short).toEqual(faults(800))
  const wide = found().find(({ kind }) => kind === 'over')
  expect(wide?.path).toBe('/cards')
  expect(wide?.box).toContain('section[data-card]')
  await page.setViewportSize({ width: 700, height: 900 })
  await expect.poll(short).toEqual([...faults(700), ...faults(800)])
  await context.close()
})
