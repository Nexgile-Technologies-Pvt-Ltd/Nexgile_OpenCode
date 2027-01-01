/**
 * The walk over the epic KNW (#2118): one knowledge base out of a website that shows its text only after its scripts have run, a folder of SharePoint and three files of a person. While people go on asking,
 * its index moves into a Neo4j of the company and back. A right that somebody loses in SharePoint is gone from every answer within minutes, also from the answers out of facts. Among 100,000 facts somebody
 * finds two that contradict, repairs them, and the question that needed them gets the right answer. Whoever has no right is offered nothing, and reaches nothing by its address.
 *
 * What each part does by itself is in the tests of its own (`knowledge-sources`, `document-sources`, `source-news`, `knowledge-index`, `knowledge-facts`, `whole-graph`).
 */
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { madeBase } from './support/bases.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { madeLibrary, only } from './support/documents.ts'
import { answer, ask, button, dialog, KINDS, main, QUESTION, toFacts } from './support/facts.ts'
import { fits } from './support/fits.ts'
import { type InDatabase, testedWell, typeDatabase } from './support/indexes.ts'
import { settled } from './support/settled.ts'
import { madeSite } from './support/sites.ts'
import { walkTo } from './support/walk.ts'
import { chosen, looks, rests, WHOLE } from './support/whole-graph.ts'

/** It has every part for knowledge. */
const AREA = 'waterworks'
const REASON = 'Reason, for the record'
const PARTS_LIST = 'Parts list\nPump P-20 is built into unit U-7.\nPump P-20 is built into unit U-9.\nPump P-20 replaces pump P-18.'
const ORDERS = '# Order book\n\nOrder 4711 waits for unit U-7.\n\nOrder 4712 waits for unit U-9.\n'
const AT_NIGHT = '# Order book of the night\n\nOrder 4713 waits for unit U-7.\n'
const FILES: Array<[name: string, text: string]> = [
  ['deliveries.md', '# Deliveries\n\nSupplier Nordwerk delivers pump P-20.\n'], ['canteen.md', '# The canteen\n\nOn Friday there is fish.\n'], ['keys.md', '# Keys\n\nThe porter has the key of the store room.\n'],
]
/** What somebody asks, and what the first part of the answer has to say. One for each place that the base reads. */
const ASKED = [['Which pump replaces pump P-18?', 'Pump P-20 replaces pump P-18.'], ['Which order waits for unit U-9?', 'Order 4712 waits for unit U-9.'], ['When is there fish in the canteen?', 'On Friday there is fish.']] as const
const newMail = (who: string): string => `${who}-${crypto.randomUUID().slice(0, 8)}@acme.test`
const shot = async (page: Page, name: string): Promise<void> => {
  // WebKit puts a style into the page for a picture, which our page refuses: so only for whoever wants to see them
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/walk-knowledge-${name}.png` })
}
const said = (page: Page, words: string): Promise<void> => expect(page.getByRole('status').filter({ hasText: words }).first()).toBeAttached({ timeout: 30_000 })
const usedNow = (page: Page): Locator => main(page).getByRole('region', { name: /Used now$/ })

interface Somebody {
  page: Page
  context: BrowserContext
  /** What the Runtime answers this person, with its status. */
  call(method: string, path: string, data?: unknown): Promise<{ status: number; body: any }>
}
async function somebody(bench: Bench, browser: Browser, name: string, roles: Record<string, string[]>, email: string): Promise<Somebody> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await bench.signInAs(context, name, roles, { email })
  return {
    context, page: await context.newPage(),
    async call(method, path, data) {
      const got = await context.request.fetch(`${bench.address}/api/v1/areas/${AREA}${path}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data !== undefined && { data }) })
      const text = await got.text()
      return { status: got.status(), body: text.startsWith('{') ? JSON.parse(text) : text }
    },
  }
}

test('one base out of a website, SharePoint and files: its index moves to Neo4j and back, a right is taken away, and among 100,000 facts two that contradict are repaired', async ({ browser, bench }) => {
  test.setTimeout(600_000)
  const [mailOfAdam, mailOfMia] = [newMail('adam'), newMail('mia')]
  const [adam, mia, ben, nora, grace] = [
    await somebody(bench, browser, 'Adam Admin', { [AREA]: ['administrator', 'support'] }, mailOfAdam), await somebody(bench, browser, 'Mia Member', { [AREA]: ['support'] }, mailOfMia),
    await somebody(bench, browser, 'Ben Builder', { [AREA]: ['builder'] }, newMail('ben')), await somebody(bench, browser, 'Nora Night', { [AREA]: ['payroll'] }, newMail('nora')),
    await somebody(bench, browser, 'Grace Globex', { scriptorium: ['administrator'] }, newMail('grace')),
  ]
  const site = await madeSite(bench, { isDrawn: true })
  await bench.tell('changeWebsite', { origin: site.origin, path: '/plant', text: PARTS_LIST, isDrawn: true })
  const library = await madeLibrary(bench, { 'Guides/Order book.md': ORDERS, 'Guides/Night/Order book of the night.md': AT_NIGHT }, { readers: [mailOfAdam, mailOfMia] })
  const id = await madeBase(bench, { area: AREA, title: 'The plant' })
  const at = `${bench.address}/areas/${AREA}/knowledge-bases/${id}`
  const base = `/knowledge-bases/${id}`
  const found = async (who: Somebody, question: string): Promise<string[]> => {
    const { status, body } = await who.call('POST', `${base}/search`, { question })
    expect([question, status]).toEqual([question, 200])
    return body.parts.map((part: { text: string }) => part.text)
  }

  await test.step('Adam brings a website with scripts, a folder of SharePoint and three files into one base', async () => {
    const { page } = adam
    await page.goto(`${at}/sources/new`)
    await main(page).getByLabel('Address of the website').fill(`${site.origin}/plant`)
    await main(page).getByLabel('Clicks deep, at most').fill('0')
    await main(page).getByText('How pages are read: Plain').click()
    await main(page).getByRole('radio', { name: 'By itself', exact: true }).check()
    await button(page, 'Add and read it').click()
    await expect(page).toHaveURL(`${at}/sources`)
    await main(page).getByRole('link', { name: 'Add a source' }).last().click()
    await main(page).getByRole('radio', { name: /^SharePoint/ }).check()
    const tree = main(page).getByRole('tree')
    for (const name of ['IT Service', library.name]) await tree.getByRole('treeitem', { name }).last().locator('[data-door]').click()
    await tree.getByRole('treeitem', { name: 'Guides' }).last().click()
    await expect(main(page).getByRole('radio', { name: 'As in SharePoint' })).toBeChecked()
    await button(page, 'Add and read it').click()
    await said(page, 'The source is added, and SharePoint is being read now.')
    await page.goto(at)
    await page.locator('[data-chooser="files"]').setInputFiles(FILES.map(([name, text]) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(text) })))
    await expect(page.getByRole('region', { name: 'Files that you are adding' })).toHaveAttribute('data-adding', 'over', { timeout: 30_000 })
    await expect.poll(async () => {
      const [{ body: sources }, { body: now }] = [await adam.call('GET', `${base}/sources`), await adam.call('GET', base)]
      return [sources.sources.map((one: any) => [one.kind, one.open === null, one.last?.state]).sort(), now.waiting]
    }, { timeout: 120_000 }).toEqual([[['sharepoint', true, 'done'], ['website', true, 'done']], 0])
    await page.reload()
    for (const name of ['Parts list', 'Order book', 'Order book of the night', 'deliveries', 'canteen', 'keys']) await expect(main(page).getByRole('row', { name: new RegExp(name) }).first()).toBeVisible()
    // the whole way to a document in a folder below the chosen one
    await expect(main(page).getByRole('row', { name: /Order book of the night/ })).toContainText('SharePoint · IT Service / Guides / Night')
    await expectAccessible(page)
    await shot(page, '1-one-base')
  })

  await test.step('Mia finds what each of the three places says', async () => {
    const { page } = mia
    await page.goto(`${at}/test`)
    for (const [question, says] of ASKED) {
      await main(page).getByLabel('Question', { exact: true }).fill(question)
      await button(page, 'Search').click()
      await expect(main(page).locator('[data-part]').first()).toContainText(says)
    }
    await shot(page, '2-what-mia-finds')
  })

  /** Mia goes on asking while `deed` is done, one question after the other. Every answer has to have the right part first. */
  const whileAsking = async (deed: () => Promise<void>): Promise<number> => {
    let isOver = false
    let asked = 0
    const asking = (async () => {
      while (!isOver) {
        const [question, says] = ASKED[asked % ASKED.length]!
        expect((await found(mia, question))[0], `question ${asked + 1}`).toContain(says)
        asked += 1
      }
    })()
    try {
      await Promise.race([deed(), asking])
    } finally {
      isOver = true
    }
    await asking
    return asked
  }
  const neo4j = (await bench.tell('database_index', { store: 'neo4j' })) as InDatabase
  const moves = async (): Promise<number> => whileAsking(async () => {
    const { page } = adam
    await page.goto(`${at}/index?store=neo4j`)
    await expect(button(page, 'Test it')).toBeVisible()
    await typeDatabase(page, 'neo4j', neo4j, { isOurs: true })
    await settled(page)
    await button(page, 'Test it').click()
    await testedWell(page)
    await settled(page)
    await button(page, 'Keep it').click()
    await dialog(page).getByLabel(REASON).fill('The company has a Neo4j')
    await dialog(page).getByRole('button', { name: 'Save now' }).click()
    await expect(usedNow(page)).toContainText('Searches ask it: 6 documents', { timeout: 60_000 })
    await expectAccessible(page)
    await shot(page, '3-the-index-in-neo4j')
  })
  const asked = { there: 0, back: 0 }
  await test.step('The index moves to Neo4j while Mia goes on asking', async () => {
    asked.there = await moves()
    for (const [question, says] of ASKED) expect((await found(mia, question))[0]).toContain(says)
  })

  let minutes = 0
  await test.step('SharePoint closes the folder of the night for Mia, and Mia asks until its order is gone', async () => {
    const question = 'Which order is in the order book of the night?'
    expect((await found(mia, question)).join('\n')).toContain('Order 4713')
    await library.change('Guides/Night', { grants: only(mailOfAdam) })
    const begun = Date.now()
    await expect.poll(async () => (await found(mia, question)).join('\n'), { timeout: 420_000, intervals: [1_000] }).not.toContain('4713')
    minutes = (Date.now() - begun) / 60_000
    // Adam still may read it, and Mia hears nothing of it on any page
    expect((await found(adam, question)).join('\n')).toContain('Order 4713')
    for (const path of ['', '/test', '/sources', '/facts']) {
      await mia.page.goto(`${at}${path}`)
      await expect(main(mia.page).getByRole('heading', { level: 1 })).toBeVisible()
      await expect(main(mia.page)).not.toContainText('of the night')
    }
  })

  await test.step('A model reads the facts, and Adam approves them', async () => {
    const { page } = adam
    // a pump is built into one unit alone
    const links = KINDS.links.map((link) => (link.id === 'built-into' ? { ...link, one: 'to' } : link))
    expect((await adam.call('PUT', `${base}/facts/kinds`, { ...KINDS, links, trusted: [], kindsVersion: 0 })).status).toBe(200)
    await page.goto(`${at}/facts`)
    await button(page, 'Let a model read them').click()
    await dialog(page).getByLabel('The most that it may cost, in US dollars').fill('2.50')
    await dialog(page).getByRole('button', { name: 'Begin' }).click()
    await expect(main(page).locator('[data-reading]')).toHaveAttribute('data-state', 'done', { timeout: 60_000 })
    await expect(main(page).locator('[data-reading]')).toContainText('7 new facts found.')
    await main(page).getByRole('link', { name: '7 facts wait for a person' }).click()
    for (const title of ['Parts list', 'Order book', 'Order book of the night', 'deliveries']) {
      await main(page).getByRole('link', { name: title, exact: true }).click()
      await button(page, /^Approve \d$/).click()
      await expect(main(page)).toContainText('Nothing of this document waits any more.')
      await main(page).getByRole('link', { name: 'Facts that wait for a person' }).click()
    }
  })

  await test.step('A question over several documents: each person gets what they may read, and the contradiction shows', async () => {
    await adam.page.goto(`${at}/facts`)
    await ask(adam.page)
    await expect(answer(adam.page)).toContainText('3 × Order: 4711, 4712, 4713')
    await mia.page.goto(`${at}/facts`)
    await ask(mia.page)
    await expect(answer(mia.page)).toContainText('2 × Order: 4711, 4712')
    await expect(answer(mia.page)).not.toContainText('4713')
  })

  await test.step('Among 100,000 facts Adam finds the two that contradict, and repairs them', async () => {
    const { page } = adam
    await bench.tell('manyFacts', { area: AREA, base: id, count: 140_000, without: 'built-into' })
    expect((await adam.call('GET', `${base}/facts/whole`)).body.facts).toBeGreaterThan(100_000)
    const begun = Date.now()
    await page.goto(at + WHOLE)
    await rests(page)
    const took = Date.now() - begun
    test.info().annotations.push({ type: 'measured', description: `100,000 facts as a whole: ${took} ms until nothing moves` })
    await shot(page, '4-the-whole-graph')
    await expect(looks(page, 'contradictions')).toContainText('1')
    await looks(page, 'contradictions').getByRole('button').click()
    await expect(looks(page, 'contradictions')).toContainText('Pump P-20 “is built into”: 2 things, and there can be only one')
    await looks(page, 'contradictions').getByRole('button', { name: 'P-20' }).click()
    await expect(chosen(page).getByRole('heading')).toHaveText('P-20')
    await expectAccessible(page)
    await shot(page, '5-two-that-contradict')
    await looks(page, 'contradictions').getByRole('link', { name: 'Show its facts' }).click()
    const around = main(page).locator('[data-around]')
    await around.locator('[data-fact]').filter({ hasText: 'U-9' }).getByRole('button', { name: 'Not true' }).click()
    await expect(around).toContainText('Taken out of the answers')
    // the answer that needed the two is right now, for each of them
    await mia.page.goto(`${at}/facts`)
    await ask(mia.page, QUESTION)
    await expect(answer(mia.page)).toContainText('1 × Order: 4711')
    await expect(answer(mia.page)).not.toContainText('4712')
    await shot(mia.page, '6-the-right-answer')
    await toFacts(page)
    await ask(page)
    await expect(answer(page)).toContainText('2 × Order: 4711, 4713')
  })

  await test.step('Mia does the same with the keyboard alone: a question, the document behind its answer, and the facts as a table', async () => {
    const { page } = mia
    await page.goto(`${at}/test`)
    await walkTo(page, main(page).getByLabel('Question', { exact: true }))
    await page.keyboard.type(ASKED[1][0])
    await page.keyboard.press('Enter')
    await expect(main(page).locator('[data-part]').first()).toContainText(ASKED[1][1])
    await page.goto(`${at}/facts`)
    await walkTo(page, main(page).getByLabel('Question to the facts'))
    await page.keyboard.type(QUESTION)
    await page.keyboard.press('Enter')
    await expect(answer(page)).toContainText('1 × Order: 4711')
    await walkTo(page, answer(page).getByRole('link', { name: '1 Parts list' }))
    await page.keyboard.press('Enter')
    await expect(main(page).locator('[data-marked]')).toBeFocused()
    await page.goto(at + WHOLE)
    await rests(page)
    // one of three ways to look at them, and the arrows go from one to the next
    await walkTo(page, main(page).getByRole('radio', { name: 'Whole graph' }))
    await page.keyboard.press('ArrowRight')
    await expect(main(page).locator('[data-list]').getByRole('row').nth(3)).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('The same on a phone, in German and in the dark: every page of the base fits, and a thumb hits what can be pressed', async () => {
    for (const [width, colorScheme] of [[390, 'light'], [320, 'dark']] as const) {
      const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width, height: 844 }, colorScheme, locale: 'de-DE' })
      await bench.signInAs(context, 'Adam Admin', { [AREA]: ['administrator', 'support'] }, { email: mailOfAdam })
      const page = await context.newPage()
      for (const path of ['', '/sources', '/index', '/test', '/facts', WHOLE, '/facts?view=table&list=things&kind=part', '/versions']) {
        await page.goto(at + path)
        await expect(page.locator('html')).toHaveAttribute('lang', 'de')
        await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
        await settled(page)
        if (path === WHOLE) await rests(page)
        await fits(page)
        await expectAccessible(page)
        expect([path, await main(page).innerText()]).toEqual([path, expect.not.stringMatching(/\bbases\.\w|\{\{/)])
        const small: string[] = []
        for (const one of await main(page).getByRole('button').all()) if (((await one.boundingBox())?.height ?? 44) < 43.5) small.push(await one.innerText())
        expect([path, width, small]).toEqual([path, width, []])
        if (width === 390 && (path === '' || path === WHOLE)) await shot(page, path === '' ? '7-on-a-phone' : '8-the-graph-on-a-phone')
      }
      await context.close()
    }
  })

  await test.step('The index comes back while Mia goes on asking, and nothing of it stays at the company', async () => {
    asked.back = await whileAsking(async () => {
      const { page } = adam
      await page.goto(`${at}/index`)
      await settled(page)
      await button(page, 'Take the index away').click()
      await dialog(page).getByLabel(REASON).fill('We go back')
      await dialog(page).getByRole('button', { name: 'Take it away' }).click()
      await expect(usedNow(page)).toHaveCount(0)
      await said(page, 'The index was taken away. The knowledge base is searched in the database of the Runtime.')
    })
    for (const [question, says] of ASKED) expect((await found(mia, question))[0]).toContain(says)
    expect((await found(mia, 'Which order is in the order book of the night?')).join('\n')).not.toContain('4713')
  })

  await test.step('Whoever has no right is offered nothing, and reaches nothing by its address', async () => {
    const doors: Array<[method: string, path: string, data?: unknown]> = [
      ['GET', base], ['GET', `${base}/documents`], ['GET', `${base}/sources`], ['GET', `${base}/index`], ['GET', `${base}/facts`], ['GET', `${base}/facts/whole`], ['GET', `${base}/graph`],
      ['POST', `${base}/search`, { question: ASKED[0][0] }], ['POST', `${base}/facts/questions`, { question: QUESTION }], ['PUT', `${base}/facts/kinds`, { ...KINDS, trusted: [], kindsVersion: 1 }],
    ]
    // the same answer as for a base that nobody has ever made
    const [name] = base.split('/').slice(-1)
    for (const who of [nora, grace]) {
      for (const [method, path, data] of doors) {
        const [here, nowhere] = [await who.call(method, path, data), await who.call(method, path.replace(name!, 'nowhere'), data)].map(({ status, body }) => ({ status, body: JSON.stringify(body).replaceAll(name!, 'nowhere').replace(/"requestId":"[^"]*"/, '') }))
        expect([method, path, here]).toEqual([method, path, nowhere])
        expect([method, path, [403, 404].includes(here!.status)]).toEqual([method, path, true])
      }
    }
    // Ben builds agents in the area: he sees that the base is there, and reads nothing out of it
    for (const [method, path, data] of doors) {
      const { status, body } = await ben.call(method, path, data)
      console.log(`[walk] a builder: ${method} ${path.slice(base.length)} ${status}`)
      expect([method, path, status < 500, /order book|canteen\.|471[1-4]|P-18|U-9|Friday/i.exec(JSON.stringify(body))?.[0]]).toEqual([method, path, true, undefined])
    }
    for (const { page } of [nora, grace]) for (const path of ['', '/test', '/sources', '/index', '/facts', WHOLE]) {
      await page.goto(at + path)
      await expect(main(page)).toContainText(/There is no such|Your role does not allow this/)
      await expect(main(page)).not.toContainText('The plant')
    }
    // Mia searches, and changes nothing: neither on a page nor by a route
    for (const [method, path, data] of [['PUT', `${base}/facts/kinds`, { ...KINDS, trusted: [], kindsVersion: 1 }], ['POST', `${base}/index/take-away`, { reason: 'Mine' }], ['GET', `${base}/index`]] as const)
      expect([path, [403, 404].includes((await mia.call(method, path, data)).status)]).toEqual([path, true])
  })
  await test.info().attach('measured.json', { body: JSON.stringify({ questionsWhileItMovedThere: asked.there, questionsWhileItCameBack: asked.back, minutesUntilTheRightWasGone: minutes }, null, 2) })
  console.log(`[walk] ${asked.there} questions while the index moved to Neo4j, ${asked.back} while it came back, each with the right part first; the right was gone after ${minutes.toFixed(2)} minutes`)
  expect(asked.there).toBeGreaterThan(5)
  expect(minutes).toBeLessThan(5)
  for (const { context } of [adam, mia, ben, nora, grace]) await context.close()
})
