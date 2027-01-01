/** Pages of HTML and files for programs that a run has written (#2204): somebody looks at them before they leave, in a closed window, as a tree or as text, and sees what did not fit. */
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'

const PRODUCT = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>{{name}}</title>
<style>body { font: 16px sans-serif; margin: 1.5rem } h1 { font-size: 1.8rem } img { max-width: 100%; height: auto }</style></head>
<body><main><h1>{{name}}</h1><p id="price">EUR {{price}}</p><img src="{{front}}" alt="From the front" width="80" height="112">
<script>document.title = 'taken over'; parent.document.title = 'taken over'; top.location = 'https://elsewhere.example/'</script>
<img src="https://elsewhere.example/dot.png" alt="A dot"><form action="https://elsewhere.example/"><button>Buy</button></form>
<p><a href="https://shop.example.com/lamp">In the shop</a></p></main></body>
</html>`
const page = (price: string, more: object = {}) => ({
  content: '', as: 'html', name: 'turnover', template: 'product.html', fills: { front: 0 }, data: { name: 'Lamp <b>Ä</b> "Süd"</script><script>top.x = 1</script>', price },
  source: { way: 'template', kind: 'html', words: PRODUCT, name: 'Product', html: {} }, ...more,
})
const AMOUNT = { type: 'string', format: 'decimal' }
const TURNOVER = {
  type: 'object',
  properties: { month: { type: 'string' }, currency: { type: 'string' }, total: AMOUNT, articles: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, total: AMOUNT }, required: ['name', 'total'] } } },
  required: ['month', 'currency', 'total', 'articles'],
}
const json = (layout = 'readable') => ({ way: 'value', as: 'json', shape: TURNOVER, how: { layout } })
const turnover = (others: string | null) => ({ month: '2026-12', currency: 'EUR', total: '112400.00', articles: [{ name: 'Lamps', total: '48300.00' }, { name: 'Bulbs', total: '33200.00' }, { name: 'Others', total: others }] })
const LINES = { way: 'value', as: 'jsonl', shape: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' }, name: { type: 'string' }, price: AMOUNT }, required: ['sku'] } }, how: {} }
const many = (count: number) => Array.from({ length: count }, (_, n) => ({ sku: `S-${n + 1}`, name: `Pump ${n + 1}`, price: `${n}.90` }))

async function open(bench: Bench, context: BrowserContext, area: string, writes: object[], { at = -1, roles = ['operator'] } = {}) {
  const made: { run: string; files: string[] } = await bench.tell('files', { area, files: [{ name: 'lamp.png' }], writes })
  await bench.signInAs(context, 'Olga', { [area]: roles })
  const opened = await context.newPage()
  await opened.goto(`${bench.address}/areas/${area}/runs/${made.run}/files/${made.files.at(at)}`)
  return { page: opened, ...made }
}
const shown = (on: Page, name: string): Locator => on.getByRole('region', { name, exact: true })
const inList = (on: Page, name: string, group = 'What the run made'): Locator => on.getByRole('region', { name: group }).getByRole('listitem').filter({ hasText: name })
const phone = (browser: Browser, width: number): Promise<BrowserContext> => browser.newContext({ hasTouch: true, isMobile: true, locale: 'de-DE', colorScheme: 'dark', viewport: { width, height: 800 } })

test('a page of HTML is shown in a closed window: nothing in it runs, and the page says what was taken out', async ({ context, bench }) => {
  const asked: string[] = []
  context.on('request', (request) => void (request.url().includes('elsewhere.example') && asked.push(request.url())))
  const { page: on, files } = await open(bench, context, 'showroom', [page('49.00'), page('59.00')])
  const view = shown(on, 'turnover.html')
  const frame = view.getByTitle('The page turnover.html')
  await expect(frame).toHaveAttribute('sandbox', '')
  const inside = view.frameLocator('iframe')
  await expect(inside.getByRole('heading', { level: 1 })).toHaveText('Lamp <b>Ä</b> "Süd"</script><script>top.x = 1</script>')
  await expect(inside.getByText('EUR 59.00')).toBeVisible()
  await expect(inside.getByRole('img', { name: 'From the front' })).toHaveJSProperty('naturalWidth', 10)
  await expect(view).toContainText('Taken out: 1 script, 1 picture from outside, 2 parts of forms')
  await expect(view).toContainText('Title and language are there')
  await expect(view).toContainText('Shown in a closed window: no program, no network, no forms.')
  await expect(inList(on, 'turnover.html')).toContainText('Web page, from the template “product” · version 2')
  // it is a page of nobody: not of the Console, whose title and address it wanted
  await expect(on).toHaveTitle(/Nexgile Console|Runs/)
  await expect(on).toHaveURL(new RegExp(`${files[2]}$`))
  expect(await on.evaluate(() => 'x' in window)).toBe(false)
  expect(await on.frames().at(-1)!.evaluate(() => [origin, document.scripts.length])).toEqual(['null', 0])
  expect(asked).toEqual([])
  await expectAccessible(on)

  // by itself, the address gives a file to save and no page
  const [saved] = await Promise.all([on.waitForEvent('download'), on.evaluate((to) => void window.open(to ?? ''), await frame.getAttribute('src'))])
  expect(saved.suggestedFilename()).toBe('turnover.html')

  await view.getByRole('button', { name: 'As text' }).press('Enter')
  await expect(view.getByRole('region', { name: 'The text of turnover.html' })).toContainText('<p id="price">EUR 59.00</p>')
  await expect(view.getByRole('region', { name: 'The text of turnover.html' })).toContainText('src="data:image/png;base64,…"')
  await expect(frame).toHaveCount(0)
  await expect(view.getByRole('button', { name: 'As text' })).toHaveAttribute('aria-pressed', 'true')
  await expectAccessible(on)
  await view.getByRole('button', { name: 'Compare with 1' }).click()
  await expect(view.locator('del')).toHaveText(['Gone: 49.00'])
  await expect(view.locator('ins')).toHaveText(['New: 59.00'])
  await expect(view.getByRole('button', { name: 'As text' })).toHaveCount(0)
  await view.getByRole('button', { name: 'Compare with 1' }).click()
  await view.getByRole('button', { name: 'As text' }).click()
  await view.getByRole('combobox', { name: 'Version' }).selectOption(files[1]!)
  await expect(inside.getByText('EUR 49.00')).toBeVisible()
})

test('JSON is a tree that opens and closes, with the keyboard too, and two versions are compared by their values', async ({ context, bench }) => {
  const { page: on } = await open(bench, context, 'counting-house', [
    { content: '', as: 'json', name: 'turnover', source: json('compact'), data: turnover('30900.00') },
    { content: '', as: 'json', name: 'turnover', source: json('compact'), data: turnover('31000.00') },
  ])
  const view = shown(on, 'turnover.json')
  const tree = view.getByRole('region', { name: 'The text of turnover.json' })
  await expect(tree).toContainText('"total": "112400.00",')
  await expect(view).toContainText('Written in one line, as short as possible.')
  await expect(inList(on, 'turnover.json')).toContainText('JSON file · version 2')
  const others = tree.getByRole('button', { name: '{ "name": "Others", "total": "31000.00" }' })
  await others.focus()
  await on.keyboard.press('Enter')
  await expect(tree.getByRole('listitem').filter({ hasText: /^"total": "31000\.00"$/ })).toBeVisible()
  const articles = tree.getByRole('button', { name: '"articles": [ 3 entries' })
  await expect(articles).toHaveAttribute('aria-expanded', 'true')
  await articles.click()
  await expect(tree.getByRole('button', { name: '"articles": [ { … }, { … }, { … } ]' })).toHaveAttribute('aria-expanded', 'false')
  // a short file is seen at a glance
  await expect(view.getByRole('searchbox')).toHaveCount(0)
  await expectAccessible(on)
  await view.getByRole('button', { name: 'As text' }).click()
  await expect(tree).toHaveText('{"month":"2026-12","currency":"EUR","total":"112400.00","articles":[{"name":"Lamps","total":"48300.00"},{"name":"Bulbs","total":"33200.00"},{"name":"Others","total":"31000.00"}]}')
  await view.getByRole('button', { name: 'Compare with 1' }).click()
  await expect(view).toContainText('1 place is different.')
  await expect(view.locator('del')).toHaveText(['Gone: 30900.00'])
})

test('what does not fit its shape is no file: it is marked where it stands, and nobody saves it', async ({ context, bench }) => {
  const { page: on, run, files } = await open(bench, context, 'back-office', [
    { unfit: { name: 'turnover', source: json(), data: turnover(null) } },
    { unfit: { name: 'half', source: json(), data: { month: '2026-12', total: 'much', articles: [{ name: 'Lamps' }] } } },
  ], { at: 1 })
  await expect(inList(on, 'turnover.json')).toContainText('What came does not fit its shape, so it was not written.')
  const view = shown(on, 'turnover.json')
  await expect(view).toContainText('This file was not written: what came does not fit its shape. Nobody gets it. This is what came.')
  await expect(view).toContainText('1 thing does not fit')
  await expect(view).toContainText('articles[2].total: Here has to be an exact amount, not nothing (null).')
  await expect(view.getByRole('button', { name: '{ "name": "Others", "total": null (does not fit) }' })).toBeVisible()
  await expect(view.getByRole('link')).toHaveCount(0)
  await expect(on.getByRole('link', { name: /^Download/ })).toHaveCount(0)
  await expectAccessible(on)
  // what is missing stands where it belongs
  await inList(on, 'half.json').getByRole('link').click()
  const half = shown(on, 'half.json')
  await expect(half).toContainText('3 things do not fit')
  await expect(half.getByRole('listitem').filter({ hasText: /^currency is missing$/ })).toBeVisible()
  await expect(half.getByRole('listitem').filter({ hasText: /^total is missing$/ })).toBeVisible()
  await expect(half.getByRole('listitem').filter({ hasText: /^"total": "much" \(does not fit\),$/ })).toBeVisible()
  // the story of the run says it, and leads here
  await on.goto(`${bench.address}/areas/back-office/runs/${run}/events`)
  await expect(on.getByRole('main')).toContainText('did not write a file, because 1 value does not fit its shape.')
  await on.goto(`${bench.address}/areas/back-office/runs/${run}`)
  const line = on.getByRole('listitem').filter({ hasText: 'because 1 value does not fit its shape' })
  await line.getByRole('link', { name: 'Look at the file' }).first().click()
  await expect(on).toHaveURL(new RegExp(`${files[1]}$`))
})

test('1,000 entries are there in less than a second, and somebody finds one of them', { tag: '@speed' }, async ({ context, bench }) => {
  await listen(context)
  const { page: on, files, run } = await open(bench, context, 'stockroom', [{ content: '', as: 'jsonl', name: 'stock', source: LINES, data: many(1_000) }, { content: '', as: 'jsonl', name: 'none', source: LINES, data: [] }], { at: 1 })
  const view = shown(on, 'stock.jsonl')
  const tree = view.getByRole('region', { name: 'The text of stock.jsonl' })
  const opened: number[] = []
  for (let at = 0; at < 20; at++) {
    if (at > 0) await on.goto('about:blank')
    const began = Date.now()
    await on.goto(`${bench.address}/areas/stockroom/runs/${run}/files/${files[1]}`)
    // looked for in the page with each frame: from outside, one look is half a second after the other by then, and that would be counted too
    await on.waitForFunction(() => document.querySelector('main')?.textContent.includes('"S-200"'))
    opened.push(Date.now() - began)
    await expect(tree.getByRole('button', { name: '{ "sku": "S-200", "name": "Pump 200", "price": "199.90" }' })).toBeVisible()
  }
  const slowest = opened.toSorted((a, b) => a - b)[18]!
  console.log(`The page with a file of 1,000 entries is there after ${slowest} ms (p95 of ${opened.length})`)
  expect(slowest).toBeLessThan(1_000)
  await expect(view).toContainText('One entry on each line.')
  await expect(inList(on, 'stock.jsonl')).toContainText('1,000 rows')
  await tree.getByRole('button', { name: 'Show 200 more of 1,000' }).click()
  await expect(tree.getByRole('button', { name: /"S-400"/ })).toBeVisible()
  await view.getByRole('searchbox', { name: 'Find in this file' }).fill('pump 977')
  await expect(tree.getByRole('listitem').filter({ hasText: /^"name": "Pump 977"/ })).toBeVisible()
  await expect(view).toContainText('1 value is found.')
  await expect.poll(async () => (await heardOn(on)).filter(({ by }) => by === 'voice').map(({ text }) => text.trim())).toContain('1 value is found.')
  await expectAccessible(on)
  await view.getByRole('searchbox').fill('nobody has this')
  await expect(view).toContainText('0 values are found.')
  await view.getByRole('searchbox').fill('')
  await expect(tree.getByRole('button', { name: /"S-1"/ })).toBeVisible()
  await inList(on, 'none.jsonl').getByRole('link').first().click()
  await expect(shown(on, 'none.jsonl')).toContainText('[]')
})

for (const width of [390, 320])
  test(`on a phone of ${width} pixels, in German and in the dark: nothing is wider than the page, and each part can be hit with a thumb`, async ({ browser, bench }) => {
    const context = await phone(browser, width)
    const long = `Schadensfall <b>שלום</b> 🧾 ${'Donaudampfschifffahrt'.repeat(8)}`
    const { page: on } = await open(bench, context, `pocket-${width}`, [
      page('49.00', { name: long }), { unfit: { name: 'umsatz', source: json(), data: { ...turnover(null), currency: long } } },
      { content: '', as: 'json', name: 'umsatz', source: json(), data: { ...turnover('1.00'), currency: long } },
    ])
    const view = shown(on, 'umsatz.json')
    await expect(view).toContainText('So geschrieben, dass auch Menschen sie lesen können.')
    const entry = view.getByRole('button', { name: /"Lamps"/ })
    const box = await entry.boundingBox()
    expect(box!.height).toBeGreaterThan(THUMB)
    await entry.tap()
    await expect(entry).toHaveCount(0)
    await fits(on)
    await expectAccessible(on)
    await on.getByRole('region', { name: 'Was der Lauf erstellt hat' }).getByRole('link', { name: /Donaudampf/ }).first().click()
    await expect(on.getByText('In einem geschlossenen Fenster gezeigt: kein Programm, kein Netz, keine Formulare.')).toBeVisible()
    await expect(on.frameLocator('iframe').getByText('EUR 49.00')).toBeVisible()
    await fits(on)
    await expectAccessible(on)
    await context.close()
  })

test('while the answer is on its way the page says so, and when it does not come, one sentence', async ({ context, bench }) => {
  let isSlow = true
  await context.route(/\/files\/[^/]+\/text$/, async (route) => {
    if (!isSlow) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no","requestId":"1"}}' })
    isSlow = false
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue()
  })
  const { page: on } = await open(bench, context, 'slow-lane', [{ content: '', as: 'json', name: 'turnover', source: json(), data: turnover('1.00') }])
  const view = shown(on, 'turnover.json')
  await expect(view.locator('[data-not-yet]')).toBeVisible()
  await expect(view.getByRole('region', { name: 'The text of turnover.json' })).toBeVisible()
  await on.reload()
  await expect(view).toContainText('The text of this file cannot be shown here. Download the file to read it.')
  await expect(view.getByRole('link', { name: 'Download: turnover.json' })).toBeVisible()
})
