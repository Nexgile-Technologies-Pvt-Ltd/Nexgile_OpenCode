/** The pages of Studio in a browser: each one on a desktop, a phone and the narrowest window, and what happens when things go wrong. */
import type { Page, Route } from 'playwright'
import { fallen, flaws, goTo, inWindow, isApi, looksRight, nonsense, settled, stops, type Window } from '../browser.ts'
import { editor, owner, stranger, viewer, type Person } from '../people.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { at, fixture, ORG, project, save, type TextFile } from '../studio.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>): Scenario => ({ id, area: 'pages', kind, priority, title, steps, expected, run })
const STUDIO = `/o/${ORG}/studio`
const RIGHT = 'No error in the program, no answer from 500 on, no text that a program forgot, nothing to push sideways, a title, a main heading, and no serious barrier (WCAG 2.2 AA).'
const looks = 'on a desktop, on a phone in dark colours, and in a window of 320 pixels, which is also a desktop at 400 percent'

let shared: Promise<string> | undefined
/** One project for the scenarios that only look. */
const example = (): Promise<string> => (shared ??= project(fixture('refund'), 'Refunds of the pages').then(({ id }) => id))

const PLACES: Array<[string, string]> = [['the start page', ''], ['a new agent', '/start'], ['the connected Runtimes', '/runtimes'], ['the list of all agents', '/agents'], ['the app store', '/store'], ['the shared texts', '/texts'], ['a new shared text', '/texts/new']]
const VIEWS: Array<[string, string]> = [['the picture', 'picture'], ['the code', 'code'], ['the business map', 'map'], ['the documents', 'documents'], ['the decision tables', 'tables'], ['the assistant', 'assistant'], ['trying a draft', 'try'], ['the test sets', 'tests'], ['the versions', 'versions'], ['the releases', 'releases'], ['Git', 'git']]

const PATHS = ['', '/start', '/runtimes', '/agents', '/store', '/texts']
const viewsOf = (id: string): string[] => VIEWS.map(([, view]) => `/projects/${id}/${view}`)
/** Does something in each place, a few at the same time, and says for which it did not go well. */
async function each(paths: readonly string[], work: (path: string) => Promise<string | null>, atOnce = 3): Promise<number> {
  const left = [...paths], bad: string[] = []
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let path = left.shift(); path !== undefined; path = left.shift()) {
      const said = await work(path).catch((error: unknown) => short(error instanceof Error ? error.message : error, 300))
      if (said) bad.push(`${path.replace(/projects\/[0-9a-f-]{36}/, 'project') || 'the start page'}: ${said}`)
    }
  }))
  must(bad.length === 0, bad.join(' | '))
  return paths.length
}
const wrongWith = async ({ page, wrong }: Window): Promise<string | null> => [...(await fallen(page)), ...(await flaws(page)), ...wrong].join('; ') || null
const opens = (who: () => Promise<Person>, options = {}, ready: (window: Window) => Promise<string | null> = wrongWith) => async (path: string) =>
  inWindow(await who(), async (window) => (await goTo(window.page, `${STUDIO}${path}`), ready(window)), options)
/** Answers each request to the service with `answer`, as long as `is.on`. */
const answered = async (page: Page, is: { on: boolean }, answer: (route: Route) => Promise<void>) => page.route((url) => isApi(url) && url.pathname.includes('/studio'), (route) => (is.on ? answer(route) : route.fallback()))

const EVIL = '<img src=x onerror="window.ran=1"><script>window.ran=1</script>'
const evil = (files: TextFile[]): TextFile[] => files.map(({ path, content }) => ({ path, content: content.replace(/^(\s*(?:- )?(?:title|description|label|question): ).*$/gm, (_, head: string) => `${head}'${EVIL} "quoted" javascript:alert(1)'`) }))
const big = (): TextFile[] => [
  ...fixture('refund'),
  ...Array.from({ length: 400 }, (_, i) => ({ path: `documents/note-${i}.md`, content: `---\nid: note-${i}\ntitle: Note ${i} about what somebody has to know\n---\n${'A line of the note.\n'.repeat(60)}` })),
]
/** Everything can be read, and hardly anything of it is right. What cannot be read at all is refused when it is saved. */
const broken = (): TextFile[] => fixture('refund').flatMap(({ path, content }, i) => {
  if (path === 'agent-package.yaml') return []
  const wrong = [content.replace(/^( *)(?:- )?kind: .*$/gm, '$1kind: nonsense'), content.replace(/^title: .*$/m, 'title: [1, 2]'), content.replace(/^steps:[\s\S]*$/m, 'steps: 5'), content.replace(/: (?:role|person|tool|action|read|rule|agent):[\w-]+/g, ': role:nobody')]
  return [{ path, content: path.endsWith('.yaml') ? wrong[i % wrong.length]! : content }]
}).concat([{ path: 'workflows/other.yaml', content: 'id: other\ntitle: Other\nsteps:\n  - id: a\n    kind: nonsense\n  - id: a\n    kind: branch\n    branches: {}\n  - null\n' }, { path: 'agents/other.yaml', content: 'id: 7\n' }, { path: 'ontology/rules/other.yaml', content: 'id: other\ntable: []\n' }, { path: 'policies/other.cedar', content: 'permit (' }])

const whenItGoesWrong: Scenario[] = [
  row('PAG-201', 'Security', 'P0', 'A program in each title and text of a project', 'Make a project in which every title, description, label and question is HTML with a script, and open each view of it.', 'The words are there as words. Nothing of them runs, and no view breaks.', async () => {
    const { id } = await project(evil(fixture('refund')), `${EVIL} evil`)
    let seen = 0
    const views = await each([...viewsOf(id), ''], opens(owner, {}, async (window) => {
      await window.page.waitForTimeout(300)
      const { ran, images, words } = await window.page.evaluate(() => ({ ran: (window as any).ran, images: document.querySelectorAll('img[src="x"]').length, words: document.body.innerText.includes('<img src=x') }))
      seen += words ? 1 : 0
      return ran || images ? `the program of a title ran (${images} pictures)` : wrongWith(window)
    }))
    must(seen >= 6, `only ${seen} views show the words`)
    return `${views} views, ${seen} of them show the words as words`
  }),
  row('PAG-202', 'Resilience', 'P1', 'An empty project in every view', 'Open each view of a project without any file.', 'Each view says what to do first. None is empty or broken.', async () => {
    const { id } = await project()
    return `${await each(viewsOf(id), opens(owner))} views`
  }),
  row('PAG-203', 'Resilience', 'P0', 'A project full of mistakes in every view', 'Files that can be read and are wrong: kinds that do not exist, a title that is a list, steps that are a number, names of nobody. Open each view.', 'Each view shows what can be read, and says that something is wrong. None breaks.', async () => {
    const { id } = await project(fixture('refund'))
    const answer = await save(await editor(), id, 1, broken())
    must(answer.status < 300, `saving answered ${answer.status} ${short(answer.text)}`)
    return `${await each(viewsOf(id), opens(owner))} views`
  }),
  row('PAG-204', 'Performance', 'P1', 'A project with 400 documents in every view', 'Open each view of a project with more than 400 files, on a phone.', 'Each view is there within 10 seconds and does not break.', async () => {
    const { id } = await project(big())
    let slowest = 0
    const views = await each(viewsOf(id), async (path) => {
      const began = performance.now()
      const said = await opens(owner, { viewport: { width: 390, height: 844 } })(path)
      const seconds = (performance.now() - began) / 1000
      slowest = Math.max(slowest, seconds)
      return said ?? (seconds > 10 ? `it took ${seconds.toFixed(1)} seconds` : null)
    }, 2)
    return `${views} views, the slowest in ${slowest.toFixed(1)} s`
  }),
  row('PAG-205', 'Security', 'P0', 'Somebody who may only look opens every page', 'As a viewer, open each page and each view.', 'Every page opens. No button to save, delete or publish is there.', async () => {
    const id = await example()
    return `${await each([...PATHS, ...viewsOf(id)], opens(viewer, {}, async (window) => {
      const all = await window.page.locator('main').getByRole('button', { name: /^(?:save|delete|publish|new project|connect|ask for)/i }).filter({ visible: true }).allInnerTexts()
      // whoever may read may take along what they read, and may ask for more
      const buttons = all.filter((name) => !['Save as CSV', 'Save the project as a file', 'Ask for the role Editor'].includes(name.trim()))
      return buttons.length > 0 ? `a viewer has the buttons ${buttons.join(', ')}` : wrongWith(window)
    }))} pages`
  }),
  row('PAG-206', 'Isolation', 'P0', 'Somebody of another organisation opens the links', 'Send the links of each page and view to a person of another organisation.', 'They learn nothing about the project, not even its name.', async () => {
    const { id, title } = await project(fixture('smallest'), `Secret ${Date.now()}`)
    const { orgId } = (await owner()).org(ORG)
    return `${await each([...PATHS, ...viewsOf(id)], async (path) => inWindow(await stranger(), async ({ page, wrong }) => {
      const answers: string[] = []
      page.on('response', async (response) => { if (isApi(new URL(response.url())) && response.url().includes(orgId) && response.ok()) answers.push(new URL(response.url()).pathname) })
      await page.goto(`${STUDIO}${path}`)
      await settled(page)
      const text = await page.evaluate(() => document.body.innerText)
      return [text.includes(title) && 'the name of the project is on the page', answers.length > 0 && `the service answered ${answers.join(', ')}`, ...wrong].filter(Boolean).join('; ') || null
    }))} links`
  }),
  row('PAG-207', 'Resilience', 'P1', 'Addresses that lead nowhere', 'Open a project that does not exist, one with a strange id, a view that does not exist, a file and a workflow that do not exist, and very long addresses.', 'Each says that there is nothing, with a way back. None is empty or breaks.', async () => {
    const id = await example()
    const paths = ['/projects/00000000-0000-4000-8000-000000000000/picture', '/projects/nothing/picture', '/projects/%00/code', `/projects/${id}/nothing`, `/projects/${id}/code?file=nothing.yaml`, `/projects/${id}/code?file=..%2F..%2Fetc%2Fpasswd&line=99999999`, `/projects/${id}/picture?workflow=nothing&step=nothing`, `/projects/${id}/map?entry=nothing`, `/projects/${id}/versions?from=99&to=-1`, `/projects/${id}/tests/nothing`, `/projects/${id}/releases/nothing`, `/projects/${id}/try?try=nothing`, '/nothing', '/store/nothing', '/texts/nothing', `/agents?q=${'x'.repeat(3000)}`, `/projects/${id}/picture?%E0%A4%A`]
    return `${await each(paths, opens(owner, {}, async (window) => {
      const links = await window.page.getByRole('link').count()
      return links === 0 ? 'it has no way back' : wrongWith(window)
    }))} addresses`
  }),
  ...([['PAG-208', 'an error', 500, 'application/json', '{"error":{"code":"internal","message":"SECRET at Object.<anonymous> (/srv/app.ts:12)"}}'], ['PAG-215', 'a page of HTML from something in between', 503, 'text/html', '<html><h1>Bad gateway SECRET</h1><script>window.ran=1</script></html>'], ['PAG-216', 'nonsense', 200, 'application/json', '{"SECRET":[1,2']] as const).map(([id, name, status, contentType, body]) =>
    row(id, 'Resilience', 'P1', `The service answers with ${name}, then it is well again`, `Let each request of a page be answered with ${status} and ${name}, then open the page once more when the service is back.`, 'Each page says that it could not be read, and is there when the service is back. None stays empty, and none shows words of the program.', async () => {
      const of = await example()
      return `${await each([...PATHS.filter((path) => path !== '/start'), ...viewsOf(of)], async (path) => inWindow(await owner(), async ({ page, wrong }) => {
        const is = { on: true }
        await answered(page, is, (route) => route.fulfill({ status, contentType, body }))
        await page.goto(`${STUDIO}${path}`)
        // a page may ask several times before it gives up
        const said = await page.waitForFunction(() => /could not|cannot be|try again|retry|connection/i.test((document.querySelector('main') ?? document.body).innerText), null, { timeout: 40_000 }).then(() => true, () => false)
        const text = await page.evaluate(() => document.body.innerText)
        if (!said) return `it says nothing: ${short(text.slice(-200))}`
        if (/SECRET|Object\.<|Bad gateway|Unexpected token|JSON/.test(text)) return `it shows words of the program: ${short(text.slice(-200))}`
        if (/This page stopped because of an error/.test(text)) return 'the page fell over'
        is.on = false
        // the page may just have asked again: away from it, so that the late answer does not count for the next visit
        await page.goto('about:blank')
        wrong.length = 0
        await page.goto(`${STUDIO}${path}`)
        await settled(page)
        return wrongWith({ page, wrong } as Window)
      }), 4)} pages`
    })),
  row('PAG-209', 'Resilience', 'P2', 'Each answer takes three seconds', 'Hold each answer of the service back for three seconds, and open each page.', 'The page says that it loads, and is complete afterwards.', async () => {
    const id = await example()
    return `${await each([...PATHS, ...viewsOf(id)], async (path) => inWindow(await owner(), async (window) => {
      await answered(window.page, { on: true }, async (route) => { await Bun.sleep(3000); await route.fallback().catch(() => {}) })
      await window.page.goto(`${STUDIO}${path}`)
      await window.page.waitForTimeout(1200)
      const early = await fallen(window.page)
      if (early.length > 0) return `while it loads: ${early.join('; ')}`
      await settled(window.page)
      return wrongWith(window)
    }), 6)} pages`
  }),
  row('PAG-210', 'Function', 'P1', 'Through all views, back, forward and a reload', 'Go through the views of a project with their links, then back to the first one, forward again, and load the last one again.', 'Each step shows the view of its address, and no error comes.', async () => inWindow(await owner(), async (window) => {
    const { page } = window, id = await example()
    await goTo(page, `${STUDIO}/projects/${id}/picture`)
    const been = [new URL(page.url()).pathname]
    for (const [, view] of VIEWS.slice(1)) {
      const link = page.locator(`a[href*="/projects/${id}/${view}"]`).filter({ visible: true }).first()
      if ((await link.count()) === 0) continue
      await link.click()
      await page.waitForURL((url) => url.pathname.includes(`/${view}`))
      await settled(page)
      been.push(new URL(page.url()).pathname)
    }
    must(been.length >= 9, `only ${been.length} views have a link`)
    for (const place of been.slice(0, -1).reverse()) {
      await page.goBack()
      await page.waitForURL((url) => url.pathname === place, { timeout: 8000 })
    }
    for (const place of been.slice(1)) {
      await page.goForward()
      await page.waitForURL((url) => url.pathname === place, { timeout: 8000 })
    }
    await settled(page)
    await page.reload()
    await settled(page)
    const said = await wrongWith(window)
    must(!said, said ?? '')
    return `${been.length} views, back and forward`
  })),
  row('PAG-211', 'Accessibility', 'P0', 'Only with the keyboard through each page', 'Press Tab through each page and view, up to 60 times.', 'Each stop has a name, is in the window, and shows that it is the one.', async () => {
    const id = await example()
    let all = 0
    const pages = await each([...PATHS, ...viewsOf(id)], opens(owner, {}, async ({ page }) => {
      const found = await stops(page)
      all += found.length
      const bad = found.filter(({ name, isSeen, isMarked }) => name === '' || !isSeen || !isMarked)
      return found.length < 3 ? `only ${found.length} stops` : bad.length > 0 ? bad.slice(0, 4).map(({ name, tag, isSeen, isMarked }) => `${tag} "${name}"${name ? '' : ' has no name'}${isSeen ? '' : ' is not in the window'}${isMarked ? '' : ' is not marked'}`).join(', ') : null
    }))
    return `${pages} pages with ${all} stops`
  }),
  row('PAG-212', 'Compatibility', 'P2', 'A browser in Arabic, in Kathmandu, and one in German', 'Open each page with a browser that asks for another language, in a time zone with 45 minutes, and one that is behind.', 'Each page is there and shows dates and numbers. None breaks.', async () => {
    const id = await example()
    const browsers = [{ locale: 'ar-EG', timezoneId: 'Asia/Kathmandu' }, { locale: 'de-DE', timezoneId: 'America/St_Johns' }]
    let pages = 0
    for (const options of browsers) pages += await each([...PATHS, ...viewsOf(id)], opens(owner, options), 4)
    return `${pages} pages`
  }),
  row('PAG-213', 'Resilience', 'P1', 'The connection is gone while somebody saves', 'Write a line in a file, cut the connection, save, and bring the connection back.', 'The page says that it did not work, keeps the words, and saves them afterwards.', async () => {
    const { id } = await project(fixture('refund'))
    return inWindow(await editor(), async ({ page, context }) => {
      const file = 'workflows/refund.yaml', words = `# ${Date.now()} kept`
      await goTo(page, `${STUDIO}/projects/${id}/code?file=${encodeURIComponent(file)}`)
      await page.locator(`[data-code-text="${file}"] .cm-line`).first().click()
      await page.keyboard.press('Home')
      await page.keyboard.insertText(`${words}\n`)
      await context.setOffline(true)
      await page.keyboard.press('ControlOrMeta+s')
      await page.waitForTimeout(2500)
      must((await page.locator(`[data-code-text="${file}"]`).innerText()).includes(words), 'the words are gone')
      const { version } = await (await owner()).take(await at(id))
      same(version, 1, 'the version while the connection is gone')
      await context.setOffline(false)
      const done = async () => (await (await owner()).take(await at(id))).version as number
      for (let i = 0; i < 20 && (await done()) === 1; i++) {
        if (i % 5 === 1) await page.keyboard.press('ControlOrMeta+s')
        await page.waitForTimeout(700)
      }
      same(await done(), 2, 'the version afterwards')
      const { files } = await (await owner()).take<{ files: TextFile[] }>(await at(id, '/versions/2/package'))
      must(files.find(({ path }) => path === file)?.content.startsWith(words), 'the saved file does not begin with the words')
      return 'kept, and saved once as version 2'
    })
  }),
  row('PAG-214', 'Concurrency', 'P1', 'Somebody saves while the project is open in every view', 'Open each view, let a colleague save a new version, and go on working in the view.', 'No view breaks, and each shows the newest version after a reload.', async () => {
    const files = fixture('refund')
    return `${await each(viewsOf('x').map((path) => path.split('/').at(-1)!), async (view) => {
      const { id } = await project(files)
      return inWindow(await owner(), async (window) => {
        await goTo(window.page, `${STUDIO}/projects/${id}/${view}`)
        const answer = await save(await editor(), id, 1, [{ path: 'documents/new.md', content: '---\nid: new\ntitle: New\n---\nNew.\n' }])
        must(answer.status < 300, `saving answered ${answer.status}`)
        await window.page.bringToFront()
        await window.page.waitForTimeout(3000)
        const before = await wrongWith(window)
        if (before) return before
        await window.page.reload()
        await settled(window.page)
        return wrongWith(window)
      })
    })} views`
  }),
  ...VIEWS.map(([name, view], i) => row(`PAG-${221 + i}`, 'Resilience', 'P1', `Presses without sense: ${name}`, `Press, type and go back at random for 25 seconds in ${name}, with words that are no answer to anything. The same seed gives the same presses.`, 'No page breaks, no error in the program, and no answer from 500 on.', async () => {
    const { id } = await project(fixture('refund'))
    return inWindow(await owner(), async ({ page, wrong }) => {
      await page.route((url) => isApi(url), (route) => (route.request().method() === 'GET' || /\/me\/current-org$/.test(route.request().url()) || route.request().url().includes(id) ? route.fallback() : route.abort()))
      const { did, broke } = await nonsense(page, `${STUDIO}/projects/${id}/${view}`, 1000 + i, 25_000)
      must(broke.length === 0 && wrong.length === 0, `after ${did.length} presses (last: ${did.slice(-8).join(', ')}): ${[...broke, ...wrong].join('; ')}`)
      must(did.length > 30, `only ${did.length} presses`)
      return `${did.length} presses`
    })
  })),
]

export default [
  ...PLACES.map(([name, path], i) => row(`PAG-${101 + i}`, 'Accessibility', 'P1', `Studio: ${name}`, `Open ${name} ${looks}.`, RIGHT, async () => looksRight(await owner(), `${STUDIO}${path}`))),
  ...VIEWS.map(([name, view], i) => row(`PAG-${111 + i}`, 'Accessibility', 'P1', `A project: ${name}`, `Open ${name} of a project ${looks}.`, RIGHT, async () => looksRight(await owner(), `${STUDIO}/projects/${await example()}/${view}`))),
  ...whenItGoesWrong,
] satisfies Scenario[]
