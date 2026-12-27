/** The Console of the Runtime in a browser. */
import type { Page } from 'playwright'
import { fallen, flaws, goTo, inWindow, isApi, looksRight, nonsense, settled, stops, type Window } from '../browser.ts'
import { AREA, begun, booked, colleague, invoice, ran, ref, release, runNow, until } from '../bench.ts'
import { operator, visitor, Visitor } from '../runtime.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>): Scenario => ({ id, area: 'console', kind, priority, title, steps, expected, run })
const RIGHT = 'No error in the program, no answer from 500 on, no text that a program forgot, nothing to push sideways, a title, a main heading, and no serious barrier (WCAG 2.2 AA).'
const looks = 'on a desktop, on a phone in dark colours, and in a window of 320 pixels, which is also a desktop at 400 percent'

let shared: Promise<{ done: string; approval: string; question: string }> | undefined
/** A run that is over, one that waits for a yes and one that has a question. */
const work = () => (shared ??= (async () => {
  await release()
  const done = await ran('book', { ref: ref('page'), invoiceId: await invoice(), amount: '12.00' })
  const waits = async (name: string, input: { ref: string }, about: string) => {
    const id = await begun(name, input)
    return until('it waits', async () => ((await runNow(id)) as any).waitsFor.find((one: { about: string }) => one.about === about)?.id as string)
  }
  return { done: done.id, approval: await waits('book', { ref: ref('page'), invoiceId: await invoice(), amount: '700.00' } as { ref: string }, 'approval'), question: await waits('asker', { ref: ref('page') }, 'question') }
})())
const PLACES: Array<[string, string]> = [['the overview', 'overview'], ['the inbox', 'inbox'], ['the runs', 'runs'], ['the agents', 'agents'], ['the releases', 'releases'], ['the cost', 'cost'], ['the problems', 'problems'], ['the ways in', 'starts'], ['the changed tools', 'tools'], ['the changed sources', 'sources'], ['the documents', 'pages'], ['the memory', 'memory'], ['people and keys', 'access']]
const IN = `/areas/${AREA}`
const ALL = PLACES.map(([, path]) => `${IN}/${path}`)
const waitsFor = async (run: string): Promise<string> => until('it waits', async () => ((await runNow(run)) as any).waitsFor[0]?.id as string)
/** A run that waits for a yes about 700 euros. */
async function asked(reference = ref('ask')): Promise<{ run: string; reference: string; entry: string }> {
  await release()
  const run = await begun('book', { ref: reference, invoiceId: await invoice(), amount: '700.00' })
  return { run, reference, entry: `${IN}/inbox/${await waitsFor(run)}` }
}
async function question(reference = ref('question')): Promise<{ run: string; entry: string }> {
  await release()
  const run = await begun('asker', { ref: reference })
  return { run, entry: `${IN}/inbox/${await waitsFor(run)}` }
}
/** A page takes no press in its first moment, because it can be the second one of a double click on the page before. */
const press = async (page: Page, name: string | RegExp) => {
  const button = page.locator('main').getByRole('button', { name, exact: typeof name === 'string' })
  await button.waitFor()
  await page.waitForTimeout(900)
  await button.click()
}
const reads = async (page: Page, words: RegExp, limitMs = 20_000) =>
  must(await page.waitForFunction(({ source, flags }) => new RegExp(source, flags).test((document.querySelector('main') ?? document.body).innerText), { source: words.source, flags: words.flags }, { timeout: limitMs }).then(() => true, () => false), `the page does not say ${words}: ${short(await page.evaluate(() => (document.querySelector('main') ?? document.body).innerText.slice(-400)))}`)
const state = async (run: string, wanted: string) => until(`the run is ${wanted}`, async () => (await runNow(run)).state === wanted || null, 30_000)
const fine = async ({ page, wrong }: Window): Promise<void> => {
  const found = [...(await fallen(page)), ...(await flaws(page)), ...wrong]
  must(found.length === 0, found.join('; '))
}
async function each(paths: readonly string[], work: (path: string) => Promise<string | null | void>, atOnce = 4): Promise<number> {
  const left = [...paths], bad: string[] = []
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let path = left.shift(); path !== undefined; path = left.shift()) {
      const said = await work(path).catch((error: unknown) => short(error instanceof Error ? error.message : error, 300))
      if (said) bad.push(`${path}: ${said}`)
    }
  }))
  must(bad.length === 0, bad.join(' | '))
  return paths.length
}

const doing: Scenario[] = [
  row('CON-201', 'Function', 'P0', 'Say yes in the inbox', 'Open an approval of 700 euros in the inbox and press the button with the name of the action.', 'The page says that you said yes, the run goes on, and the finance system has exactly one refund.', async () => {
    const { run, reference, entry } = await asked()
    return inWindow(await operator(), async (window) => {
      await goTo(window.page, entry)
      await reads(window.page, /EUR\s700\.00/)
      await press(window.page, 'Book a refund')
      await reads(window.page, /You said yes to/)
      await state(run, 'done')
      same((await booked(reference)).length, 1, 'the refunds')
      await fine(window)
      return 'one yes, one refund'
    })
  }),
  row('CON-202', 'Function', 'P0', 'Say no with a reason', 'Open an approval, press "No, with a reason", write one and send it.', 'Nothing is booked, and the run shows the words and who wrote them.', async () => {
    const { run, reference, entry } = await asked()
    return inWindow(await operator(), async (window) => {
      const { page } = window
      await goTo(page, entry)
      await press(page, 'No, with a reason')
      await page.getByLabel('Why not?').fill('The <b>invoice</b> was paid twice. 💶')
      await press(page, 'Say no')
      await until('it is over', async () => !['running', 'waiting'].includes((await runNow(run)).state) || null)
      same((await booked(reference)).length, 0, 'the refunds')
      await goTo(page, `${IN}/runs/${run}`)
      await reads(page, /The <b>invoice<\/b> was paid twice\. 💶/)
      await fine(window)
      return `the run is ${(await runNow(run)).state}`
    })
  }),
  row('CON-203', 'Function', 'P1', 'Answer a question, first with a mistake', 'Open a question, send it empty, then with a note of more than 20 letters, then right.', 'The page says what is missing at its field, keeps what was written, and the run goes on after the right answer.', async () => {
    const { run, entry } = await question()
    return inWindow(await operator(), async (window) => {
      const { page } = window
      await goTo(page, entry)
      await press(page, 'Send the answer')
      await page.waitForTimeout(500)
      same((await runNow(run)).state, 'waiting', 'the run after an empty answer')
      await page.getByLabel('A note').fill('x'.repeat(40))
      await page.getByRole('radio', { name: 'By post' }).check()
      const kept = (await page.getByLabel('A note').inputValue()).length
      if (kept > 20) {
        await press(page, 'Send the answer')
        await page.waitForTimeout(500)
        same((await runNow(run)).state, 'waiting', 'the run after a note that is too long')
        must(await page.getByRole('radio', { name: 'By post' }).isChecked(), 'the choice is gone')
      }
      await page.getByLabel('A note').fill('Fine <i>now</i>')
      await press(page, 'Send the answer')
      await state(run, 'done')
      await fine(window)
      return `answered; the field takes ${kept} of 40 letters`
    })
  }),
  row('CON-204', 'Concurrency', 'P0', 'Yes and no at the same moment', 'Open the same approval in two windows, and press yes in one and no in the other at once.', 'One of them counts, the other one is told that somebody was faster, and at most one refund is booked.', async () => {
    const { run, reference, entry } = await asked()
    return inWindow(await operator(), async (first) => inWindow(await operator(), async (second) => {
      await Promise.all([goTo(first.page, entry), goTo(second.page, entry)])
      await press(second.page, 'No, with a reason')
      await second.page.getByLabel('Why not?').fill('No.')
      await Promise.all([press(first.page, 'Book a refund'), press(second.page, 'Say no')])
      await until('it is over', async () => !['running', 'waiting'].includes((await runNow(run)).state) || null)
      const refunds = (await booked(reference)).length
      must(refunds <= 1, `${refunds} refunds`)
      await first.page.waitForTimeout(1500)
      const says = async ({ page }: Window) => /You said (?:yes|no)/.test(await page.locator('body').innerText())
      const both = [await says(first), await says(second)]
      must(both.filter(Boolean).length <= 1, 'both windows say that their answer counted')
      await fine(first)
      return `${refunds === 1 ? 'the yes' : 'the no'} counted, ${refunds} refunds`
    }))
  }),
  row('CON-205', 'Concurrency', 'P1', 'Ten presses on yes', 'Press the button of an approval ten times as fast as a browser can.', 'One yes and one refund.', async () => {
    const { run, reference, entry } = await asked()
    return inWindow(await operator(), async ({ page }) => {
      await goTo(page, entry)
      await page.waitForTimeout(900)
      await page.locator('main').getByRole('button', { name: 'Book a refund', exact: true }).evaluate((button: HTMLButtonElement) => { for (let i = 0; i < 10; i++) button.click() })
      await state(run, 'done')
      await page.waitForTimeout(1000)
      same((await booked(reference)).length, 1, 'the refunds')
      return 'one refund'
    })
  }),
  row('CON-206', 'Resilience', 'P0', 'The connection is gone while somebody says yes', 'Open an approval, cut the connection, press yes, and bring it back.', 'The page says that nobody knows whether it arrived or that it did not, keeps the button, and one refund is booked in the end.', async () => {
    const { run, reference, entry } = await asked()
    return inWindow(await operator(), async ({ page, context }) => {
      await goTo(page, entry)
      await context.setOffline(true)
      await press(page, 'Book a refund')
      await reads(page, /did not arrive|nobody knows yet|connection|could not/i)
      same((await runNow(run)).state, 'waiting', 'the run')
      await context.setOffline(false)
      await page.waitForTimeout(1000)
      const again = page.locator('main').getByRole('button', { name: 'Book a refund', exact: true })
      if (await again.isVisible().catch(() => false)) await again.click()
      await state(run, 'done')
      same((await booked(reference)).length, 1, 'the refunds')
      return 'said so, then one refund'
    })
  }),
  row('CON-207', 'Function', 'P1', 'Stop a run', 'Open a run that waits, press Stop, choose to end it, give a reason and confirm.', 'The run ends as stopped, its approval cannot be given any more, and nothing is booked.', async () => {
    const { run, reference, entry } = await asked()
    return inWindow(await operator(), async (window) => {
      const { page } = window
      await goTo(page, `${IN}/runs/${run}`)
      await press(page, 'Stop')
      const box = page.getByRole('dialog')
      await box.getByRole('radio', { name: 'End the open runs' }).check()
      await box.getByRole('textbox').fill('The customer <b>called</b>.')
      await box.getByRole('button', { name: 'Stop now' }).click()
      await until('it is over', async () => !['running', 'waiting'].includes((await runNow(run)).state) || null)
      await goTo(page, entry)
      same(await page.locator('main').getByRole('button', { name: 'Book a refund', exact: true }).count(), 0, 'the buttons for a yes')
      same((await booked(reference)).length, 0, 'the refunds')
      await fine(window)
      return `the run is ${(await runNow(run)).state}`
    })
  }),
  row('CON-208', 'Security', 'P0', 'A program in the name of a case', 'Start runs whose case is HTML with a script, and open the lists, the run and the inbox.', 'The words are there as words, and nothing of them runs.', async () => {
    const reference = `<img src=x onerror="window.ran=1"><b>${ref('b')}</b>`.slice(0, 80)
    const { run, entry } = await asked(reference)
    return `${await each([`${IN}/runs`, `${IN}/runs/${run}`, `${IN}/runs/${run}/events`, `${IN}/inbox`, entry, `${IN}/overview`], async (path) => inWindow(await operator(), async (window) => {
      await goTo(window.page, path)
      const { ran, images } = await window.page.evaluate(() => ({ ran: (window as any).ran, images: document.querySelectorAll('img[src="x"]').length }))
      must(!ran && images === 0, 'the program of a name ran')
      if (path.includes(run)) must((await window.page.locator('body').innerText()).includes('<img src=x'), 'the words are not there')
      await fine(window)
    }))} pages`
  }),
  row('CON-209', 'Resilience', 'P1', 'The Runtime answers with an error, then it is well again', 'Let each request of each page be answered with 500, then load it once more when it is back.', 'Each page says that it could not be read. None is empty or shows words of the program, and each is there afterwards.', async () => {
    await work()
    return `${await each(ALL, async (path) => inWindow(await operator(), async (window) => {
      const { page, wrong } = window, is = { on: true }
      await page.route((url) => isApi(url) && url.pathname.includes(`/areas/${AREA}`), (route) => (is.on ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"SECRET at app.ts:12"}}' }) : route.fallback()))
      await page.goto(path)
      await reads(page, /could not|cannot|try again|did not|went wrong/i, 30_000)
      must(!/SECRET|app\.ts/.test(await page.locator('body').innerText()), 'it shows words of the program')
      is.on = false
      wrong.length = 0
      await page.reload()
      await settled(page)
      await fine(window)
    }))} pages`
  }),
  row('CON-210', 'Compatibility', 'P1', 'Every page in German', 'Open each page with a browser that asks for German, on a desktop and in a window of 340 pixels.', 'Each page is in German, without a text that is missing, and fits.', async () => {
    const { done, approval } = await work()
    return `${await each([...ALL, `${IN}/runs/${done}`, `${IN}/inbox/${approval}`], async (path) => inWindow(await operator(), async (window) => {
      await goTo(window.page, path)
      same(await window.page.evaluate(() => document.documentElement.lang), 'de', 'the language of the page')
      await fine(window)
      await window.page.setViewportSize({ width: 340, height: 700 })
      await window.page.waitForTimeout(200)
      await fine(window)
    }, { locale: 'de-DE' }))} pages`
  }),
  row('CON-211', 'Resilience', 'P2', 'Addresses that lead nowhere', 'Open an area, a run, an entry of the inbox, an agent and a page that do not exist, and ids that are none.', 'Each says that there is nothing, with a way back.', async () => `${await each(['/areas/nothing/runs', `${IN}/nothing`, `${IN}/runs/00000000-0000-4000-8000-000000000000`, `${IN}/runs/none`, `${IN}/inbox/00000000-0000-4000-8000-000000000000`, `${IN}/agents/nothing`, `${IN}/runs?state=nothing&before=nothing`, '/nothing', '/areas/%00/runs', `/areas/${'x'.repeat(2000)}/runs`], async (path) => inWindow(await operator(), async (window) => {
    await goTo(window.page, path)
    must((await window.page.getByRole('link').count()) > 0, 'it has no way back')
    await fine(window)
  }))} addresses`),
  row('CON-212', 'Security', 'P0', 'Somebody without a role in the area', 'Open each page as a person who may sign in and has no role in the area.', 'They see no run, no name and no number of the area.', async () => {
    const { done } = await work()
    const stranger = await visitor('viewer@globex.test')
    return `${await each([...ALL, `${IN}/runs/${done}`], async (path) => inWindow(stranger, async (window) => {
      const answers: string[] = []
      window.page.on('response', (response) => { if (response.ok() && new URL(response.url()).pathname.startsWith(`/api/v1/areas/${AREA}`)) answers.push(new URL(response.url()).pathname) })
      await goTo(window.page, path)
      must(answers.length === 0, `the Runtime answered ${answers.join(', ')}`)
      must(!/Adam Admin|runtime-scenarios/.test(await window.page.locator('body').innerText()), 'the page names what is in the area')
      await fine(window)
    }))} pages`
  }),
  row('CON-213', 'Accessibility', 'P0', 'Only with the keyboard through each page', 'Press Tab through each page, a run and an approval, up to 60 times.', 'Each stop has a name, is in the window, and shows that it is the one.', async () => {
    const { done, approval, question: open } = await work()
    let all = 0
    const pages = await each([...ALL, `${IN}/runs/${done}`, `${IN}/inbox/${approval}`, `${IN}/inbox/${open}`], async (path) => inWindow(await operator(), async ({ page }) => {
      await goTo(page, path)
      const found = await stops(page)
      all += found.length
      const bad = found.filter(({ name, isSeen, isMarked }) => name === '' || !isSeen || !isMarked)
      must(found.length > 3, `only ${found.length} stops`)
      must(bad.length === 0, bad.slice(0, 4).map(({ name, tag, isSeen, isMarked }) => `${tag} "${name}"${name ? '' : ' has no name'}${isSeen ? '' : ' is not in the window'}${isMarked ? '' : ' is not marked'}`).join(', '))
    }))
    return `${pages} pages with ${all} stops`
  }),
  row('CON-214', 'Security', 'P1', 'The session ends while an approval is open', 'Open an approval, sign out in another window, and press yes in the first one.', 'Nothing is booked, and the page asks to sign in again.', async () => {
    const { run, reference, entry } = await asked()
    const me = await new Visitor('owner@acme.test').signIn()
    return inWindow(me, async ({ page, context }) => {
      await goTo(page, entry)
      const other = await context.newPage()
      await goTo(other, `${IN}/overview`)
      await other.getByRole('button', { name: 'Sign out' }).click()
      await other.waitForTimeout(1000)
      await page.locator('main').getByRole('button', { name: 'Book a refund', exact: true }).click({ timeout: 3000 }).catch(() => {})
      await page.waitForTimeout(1500)
      same((await runNow(run)).state, 'waiting', 'the run')
      same((await booked(reference)).length, 0, 'the refunds')
      must(/sign in|signed out/i.test(await page.locator('body').innerText()), 'the page does not ask to sign in again')
      return 'nothing booked, and it asks to sign in'
    })
  }),
  ...PLACES.map(([name, path], i) => row(`CON-${221 + i}`, 'Resilience', 'P2', `Presses without sense: ${name}`, `Press, type and go back at random for 15 seconds in ${name}. What would change something does not arrive.`, 'No page breaks, and no error in the program.', async () => {
    await work()
    return inWindow(await operator(), async ({ page, wrong }) => {
      await page.route((url) => isApi(url), (route) => (route.request().method() === 'GET' ? route.fallback() : route.abort()))
      const { did, broke } = await nonsense(page, `${IN}/${path}`, 2000 + i, 15_000)
      must(broke.length === 0 && wrong.length === 0, `after ${did.length} presses (last: ${did.slice(-8).join(', ')}): ${[...broke, ...wrong].join('; ')}`)
      must(did.length > 20, `only ${did.length} presses`)
      return `${did.length} presses`
    })
  })),
]

export default [
  ...PLACES.map(([name, path], i) => row(`CON-${101 + i}`, 'Accessibility', 'P1', `The Console: ${name}`, `Open ${name} of an area ${looks}.`, RIGHT, async () => {
    await work()
    return looksRight(await operator(), `/areas/${AREA}/${path}`)
  })),
  ...doing,
] satisfies Scenario[]
