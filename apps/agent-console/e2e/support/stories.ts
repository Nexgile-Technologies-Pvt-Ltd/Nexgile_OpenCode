/**
 * What happens on a page while a person only listens: the page changes by itself, or two things come together. Each is told once and heard twice: in `heard.e2e.ts` as what the page
 * gives to a screen reader, and in `by-ear/stories.e2e.ts` with a real one.
 */
import { expect, type BrowserContext, type Page } from '@playwright/test'
import type { Bench } from './bench.ts'
import { settled } from './settled.ts'
import { signInEnds } from './sign-in-ends.ts'

export interface Story {
  /** `act`: what happens. It ends when the page shows all of it. `listened`: the person listens to the end before they go on. */
  open(bench: Bench, context: BrowserContext): Promise<{ page: Page; act(listened: () => Promise<unknown>): Promise<void> }>
  /** Each of these is heard once, in this order. */
  hears: RegExp[]
  /** And none of these. */
  not?: RegExp
  /** What the page says behind an open dialog. A screen reader says nothing of it, so only `heard.e2e.ts` meets it. */
  behind?: RegExp
}

const unique = (start: string): string => `${start}-${crypto.randomUUID().slice(0, 8)}`
/** The page asks for it anew, so many times. What is still the same then is not heard again. */
async function asked(page: Page, path: RegExp, times = 2): Promise<void> {
  for (let time = 0; time < times; time += 1) await page.waitForResponse((response) => path.test(new URL(response.url()).pathname))
}
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })

async function approval(bench: Bench, context: BrowserContext, more: object = {}) {
  const role = unique('lead')
  const { id } = await bench.tell('ask', { role, hours: 20, ...more })
  await bench.signInAs(context, unique('Pia'), { finance: [role, 'approver'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/inbox/${id}`)
  await settled(page)
  /** What another person does in another place. */
  const decide = async (): Promise<void> => {
    const other = await bench.tell('person', { name: 'Olga Other', roles: { finance: [role, 'approver'] } })
    await bench.tell('decide', { approval: id, person: other.id, answer: 'yes' })
  }
  return { page, id, decide }
}

const AREA = 'echo'
async function problems(bench: Bench, context: BrowserContext) {
  const names = [unique('one'), unique('two')]
  for (const name of names) await bench.tell('trouble', { area: AREA, code: 'telemetry.away', about: { collector: name }, message: `The collector ${name} does not answer.` })
  await bench.signInAs(context, unique('Olga'), { [AREA]: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/problems`)
  return { page, rows: names.map((name) => page.getByRole('listitem').filter({ hasText: name })) }
}

/** What the voice says after this. A later sentence of the same place would take the place of one that was not said yet. */
async function untilSaid(page: Page, act: () => Promise<unknown>, text: string): Promise<void> {
  const before = await page.getByRole('status').locator('p').elementHandles()
  await act()
  await expect.poll(async () => (await Promise.all(before.map((one) => one.evaluate((sentence) => sentence.isConnected)))).includes(true)).toBe(false)
  await expect(page.getByRole('status')).toHaveText(text)
}

/** The people of an area in which 120 work, and the field in which one is looked for. */
async function crowd(bench: Bench, context: BrowserContext) {
  await bench.tell('crowd', { area: 'museum', people: 120 })
  await bench.signInAs(context, 'Dora of the museum', { museum: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/museum/access`)
  // in each language
  const people = page.getByRole('region').filter({ has: page.getByRole('searchbox') })
  // a person has a list of their roles in their own entry
  const entries = people.locator('li:not(li li)')
  await expect(entries).toHaveCount(50)
  const search = async (text: string, count: number): Promise<void> => {
    await people.getByRole('searchbox').fill(text)
    await people.getByRole('searchbox').press('Enter')
    await expect(entries).toHaveCount(count)
  }
  return { page, people, search }
}

export const STORIES: Record<string, Story> = {
  'a search that finds one, the same once more, and one that finds nobody': {
    async open(bench, context) {
      const { page, search } = await crowd(bench, context)
      const act = async (listened: () => Promise<unknown>): Promise<void> => {
        for (const _ of [1, 2]) {
          await untilSaid(page, () => search('Person 0007', 1), 'The list shows 1 entry.')
          await listened()
        }
        await search('nobody has this name', 0)
      }
      return { page, act }
    },
    hears: [/^The list shows 1 entry\./, /^The list shows 1 entry\./, /^Nobody fits\./],
  },
  'the next ones, the first ones, and "back" of the browser': {
    async open(bench, context) {
      const { page, people } = await crowd(bench, context)
      const act = async (listened: () => Promise<unknown>): Promise<void> => {
        await untilSaid(page, () => button(page, 'The next ones').press('Enter'), 'The list goes on with 50 entries, and there are more.')
        await expect(people.getByText('Person 0050', { exact: true })).toBeVisible()
        await listened()
        await untilSaid(page, () => button(page, 'To the first').press('Enter'), 'The list shows 50 entries, and there are more.')
        await expect(people.getByText('Person 0050', { exact: true })).toHaveCount(0)
        await listened()
        await page.goBack()
        await expect(people.getByText('Person 0050', { exact: true })).toBeVisible()
      }
      return { page, act }
    },
    hears: [/^The list goes on with 50 entries, and there are more\./, /^The list shows 50 entries, and there are more\./, /^The list goes on with 50 entries, and there are more\./],
  },
  'a search whose answer takes long, in German': {
    async open(bench, context) {
      const { page, search } = await crowd(bench, context)
      await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
      let answer = (): void => {}
      const answered = new Promise<void>((done) => (answer = done))
      await page.route(/\/people\?.*search=/, async (route) => {
        await answered
        await route.continue()
      })
      const act = async (listened: () => Promise<unknown>): Promise<void> => {
        const searched = search('Person 0007', 1)
        await expect(page.getByRole('main').getByText('Wird geladen …')).toBeVisible()
        await listened()
        answer()
        await searched
      }
      return { page, act }
    },
    hears: [/^Die Liste zeigt 1 Eintrag\./],
    not: /^The list/,
  },
  'a search whose answer comes when the language is another one': {
    async open(bench, context) {
      const { page, search } = await crowd(bench, context)
      let answer = (): void => {}
      const answered = new Promise<void>((done) => (answer = done))
      await page.route(/\/people\?.*search=/, async (route) => {
        await answered
        await route.continue()
      })
      const act = async (listened: () => Promise<unknown>): Promise<void> => {
        const searched = search('Person 0007', 1)
        await expect(page.getByRole('main').getByText('Loading…')).toBeVisible()
        await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
        await expect(page.getByRole('main').getByText('Wird geladen …')).toBeVisible()
        await listened()
        answer()
        await searched
      }
      return { page, act }
    },
    hears: [/^Die Liste zeigt 1 Eintrag\./],
  },
  'another view of a run': {
    async open(bench, context) {
      const { id } = await bench.tell('run', { caseKey: unique('INV'), isOver: false })
      await bench.signInAs(context, unique('Aya'), { finance: ['auditor'] })
      const page = await context.newPage()
      await page.goto(`${bench.address}/areas/finance/runs/${id}`)
      const view = (name: string) => page.getByRole('navigation', { name: 'How much of it' }).getByRole('link', { name })
      await expect(view('What happened')).toBeVisible()
      const act = async (listened: () => Promise<unknown>): Promise<void> => {
        await untilSaid(page, () => view('Steps').press('Enter'), 'Now shown: Steps.')
        await expect(view('Steps')).toHaveAttribute('aria-current', 'page')
        await asked(page, new RegExp(`/runs/${id}$`))
        await listened()
        await page.goBack()
        await expect(view('What happened')).toHaveAttribute('aria-current', 'page')
      }
      return { page, act }
    },
    hears: [/^Now shown: Steps\./, /^Now shown: What happened\./],
  },
  'a file that is refused at once, and not checked any more': {
    async open(bench, context) {
      await bench.signInAs(context, unique('Pia'), { [AREA]: ['operator'] })
      const page = await context.newPage()
      await page.goto(`${bench.address}/areas/${AREA}/releases`)
      const install = page.getByRole('region', { name: 'Install a release from a file' })
      await install.getByLabel('A signed release, such as').setInputFiles({ name: 'notes.tar.gz', mimeType: 'application/gzip', buffer: Buffer.from('no release') })
      const refused = await page.request.post(`${bench.address}/api/v1/areas/${AREA}/releases`, { headers: { origin: new URL(bench.address).origin, 'content-type': 'application/gzip' }, data: Buffer.from('no release') })
      expect(refused.ok()).toBe(false)
      // the real answer, as fast as it can be
      const answer = { status: refused.status(), json: await refused.json() }
      await page.route(new RegExp(`/areas/${AREA}/releases$`), (route) => (route.request().method() === 'POST' ? route.fulfill(answer) : route.fallback()))
      const act = async (listened: () => Promise<unknown>): Promise<void> => {
        await install.getByRole('button', { name: 'Install' }).press('Enter')
        await expect(install.getByRole('alert').filter({ hasText: 'This file is no signed release.' })).toBeVisible()
        // whoever presses the next button in the same moment does not hear the alert to its end
        await listened()
        // `listen` writes an alert down 30 milliseconds after it came, and by then the dialog can have made a box of it that is no alert any more
        await page.evaluate(() => new Promise((done) => setTimeout(done, 50)))
        // what still waits to be said comes with the next sentence
        await button(page, 'Stop').press('Enter')
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('status')).toContainText('Nothing was done.')
        await listened()
        // the same refusal once more is a new one
        await install.getByRole('button', { name: 'Install' }).press('Enter')
        await expect(install.getByRole('alert').filter({ hasText: 'This file is no signed release.' })).toBeVisible()
        await listened()
      }
      return { page, act }
    },
    hears: [/This file is no signed release\./, /^Nothing was done\./, /This file is no signed release\./],
    not: /being checked/,
  },
  'an approval that somebody else gives': {
    async open(bench, context) {
      const { page, id, decide } = await approval(bench, context)
      const act = async (): Promise<void> => {
        await decide()
        await expect(page.getByRole('main').getByText('Approved by Olga Other')).toBeVisible()
        await asked(page, new RegExp(`/approvals/${id}$`))
      }
      return { page, act }
    },
    hears: [/^Approved by Olga Other\./],
  },
  'a run that waits for somebody, goes on, and ends': {
    async open(bench, context) {
      const { id } = await bench.tell('run', { caseKey: unique('INV'), isOver: false })
      await bench.signInAs(context, unique('Aya'), { finance: ['auditor'] })
      const page = await context.newPage()
      await page.goto(`${bench.address}/areas/finance/runs/${id}`)
      await expect(page.getByText('Under way', { exact: true })).toBeVisible()
      const act = async (): Promise<void> => {
        await bench.tell('approval', { run: id, role: 'finance-lead' })
        await expect(page.getByRole('main').getByText(/^Waits for an approval by “finance lead”/)).toBeVisible()
        await asked(page, new RegExp(`/runs/${id}$`))
        await bench.tell('events', { run: id, to: 'done' })
        await expect(page.getByText('Done', { exact: true }).first()).toBeVisible()
      }
      return { page, act }
    },
    hears: [/^Waits for an approval by “finance lead” since/, /^The run is over: Done\./],
  },
  'the Runtime that is away and comes back': {
    async open(bench, context) {
      const name = unique('Ada')
      await bench.signInAs(context, name, { finance: ['administrator'], sales: ['auditor'] })
      const page = await context.newPage()
      await page.goto(`${bench.address}/areas/finance/access`)
      await expect(page.getByRole('main').getByText(name, { exact: true })).toBeVisible()
      const act = async (): Promise<void> => {
        await bench.tell('stop')
        await page.getByRole('combobox', { name: 'Area' }).selectOption('Sales')
        const away = page.getByRole('banner').locator('~ *').getByText('The Runtime has not answered since')
        await expect(away).toBeVisible()
        // it asks again and again
        for (const _ of [1, 2]) await page.waitForEvent('requestfailed')
        await bench.tell('start')
        await expect(away).toHaveCount(0, { timeout: 30_000 })
      }
      return { page, act }
    },
    hears: [/^The Runtime has not answered since \d\d:\d\d\. What you see stays/, /^The Runtime answers again\./],
  },
  'the same done twice, one after the other': {
    async open(bench, context) {
      const { page, rows } = await problems(bench, context)
      const act = async (listened: () => Promise<unknown>): Promise<void> => {
        for (const row of rows) {
          await row.getByRole('button', { name: 'I have seen it' }).press('Enter')
          await expect(row).toHaveCount(0)
          await listened()
        }
      }
      return { page, act }
    },
    hears: [/^Noted: you have seen it\./, /^Noted: you have seen it\./],
  },
  'a press while the session is over, and the person signs in again': {
    async open(bench, context) {
      const { page, rows } = await problems(bench, context)
      const act = async (listened: () => Promise<unknown>): Promise<void> => {
        await expect(rows[0]!).toBeVisible()
        const signIn = await signInEnds(page)
        await rows[0]!.getByRole('button', { name: 'I have seen it' }).press('Enter')
        await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
        await listened()
        await signIn()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(page.getByRole('main').getByText('send it once more')).toBeVisible()
      }
      return { page, act }
    },
    hears: [/^Your session was over, so nothing was done\./],
    behind: /^You are not signed in\./,
  },
  'a dialog that opens and closes right after a sentence': {
    async open(bench, context) {
      const { page, rows } = await problems(bench, context)
      const act = async (listened: () => Promise<unknown>): Promise<void> => {
        await rows[0]!.getByRole('button', { name: 'I have seen it' }).press('Enter')
        await expect(rows[0]!).toHaveCount(0)
        await expect(page.getByRole('status')).toHaveText('Noted: you have seen it.')
        await listened()
        await button(page, 'Stop').press('Enter')
        await expect(page.getByRole('dialog')).toBeVisible()
        await listened()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(page.getByRole('status')).toHaveText('Nothing was done.')
      }
      return { page, act }
    },
    hears: [/^Noted: you have seen it\./, /^Nothing was done\./],
  },
  'a page that is left at once after a yes': {
    async open(bench, context) {
      const { page } = await approval(bench, context)
      const act = async (): Promise<void> => {
        await button(page, /^Book the refund: EUR/).press('Enter')
        await expect(page.getByRole('main').getByText(/^You said yes to/)).toBeVisible()
        await page.getByRole('navigation').getByRole('link', { name: 'Overview' }).press('Enter')
        await expect(page.getByRole('heading', { level: 1, name: 'Finance' })).toBeFocused()
      }
      return { page, act }
    },
    hears: [/^You said yes to “Book the refund: EUR 800\.00”\./],
  },
  'somebody else does it while the dialog asks for a reason': {
    async open(bench, context) {
      await bench.tell('bookings', { area: AREA })
      const { releaseId } = await bench.tell('bookingRelease', { area: AREA, limit: `{ sum_of: "\${input.amount}", currency: EUR, max: "${Math.floor(Math.random() * 90_000) + 6000}.00", per: day, for: agent }` })
      await bench.signInAs(context, unique('Pia'), { [AREA]: ['operator'] })
      const page = await context.newPage()
      const path = `${bench.address}/api/v1/areas/${AREA}/releases`
      await page.goto(`${bench.address}/areas/${AREA}/releases/${releaseId}`)
      await button(page, 'Retire it').click()
      await page.getByRole('dialog').getByLabel('Why?').fill('It is old.')
      const act = async (): Promise<void> => {
        const answer = await page.request.post(`${path}/${releaseId}/retire`, { headers: { origin: new URL(bench.address).origin }, data: { reason: 'In another window' } })
        expect(answer.ok()).toBe(true)
        await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 20_000 })
      }
      return { page, act }
    },
    hears: [/^The question is closed, because the page has changed in the meantime\./],
  },
  'a page that this person may not see, as long as it is open': {
    async open(bench, context) {
      const { id } = await bench.tell('ask', { role: unique('lead'), hours: 20 })
      await bench.signInAs(context, unique('Pia'), { finance: ['approver'] })
      const page = await context.newPage()
      await page.goto(`${bench.address}/areas/finance/inbox/${id}`)
      // it is no approval for this person, so the page asks for a question with this number
      const notice = page.getByRole('alert')
      await expect(notice).toContainText('This does not exist, or you may not see it')
      const act = async (): Promise<void> => {
        const words = await notice.innerText()
        // each of these answers has a number of its own, and the page keeps the first one: somebody may be writing it down
        await asked(page, new RegExp(`/questions/${id}$`), 3)
        expect(await notice.innerText()).toBe(words)
      }
      return { page, act }
    },
    hears: [],
    not: /./,
  },
  'a press that is refused, and once more in the same way': {
    async open(bench, context) {
      await bench.signInAs(context, unique('Ada'), { [AREA]: ['administrator'] })
      const page = await context.newPage()
      let refused = 0
      await page.route(/\/access-keys$/, (route) =>
        route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.', requestId: `refused-${++refused}` } } }) : route.fallback(),
      )
      await page.goto(`${bench.address}/areas/${AREA}/access`)
      await button(page, 'Make an access key').click()
      const form = page.getByRole('form', { name: 'Make an access key' })
      await form.getByLabel('What is the program called?').fill(unique('Export'))
      await form.getByRole('radio', { name: 'Auditor' }).check()
      await settled(page)
      const act = async (listened: () => Promise<unknown>): Promise<void> => {
        for (const time of [1, 2]) {
          await button(page, 'Make the key').press('Enter')
          await expect(form.getByRole('alert')).toContainText(`refused-${time}`)
          await listened()
        }
      }
      return { page, act }
    },
    hears: [/^Something went wrong in the Runtime\./, /^Something went wrong in the Runtime\./],
  },
  'another language, and then a yes in it': {
    async open(bench, context) {
      const { page } = await approval(bench, context)
      const act = async (): Promise<void> => {
        await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
        await expect(button(page, /^Book the refund: 800,00/)).toBeEnabled()
        await button(page, /^Book the refund: 800,00/).press('Enter')
        await expect(page.getByRole('main').getByText(/^Sie haben/)).toBeVisible()
      }
      return { page, act }
    },
    hears: [/^Sie haben .*Book the refund/],
    not: /^You said yes/,
  },
}
