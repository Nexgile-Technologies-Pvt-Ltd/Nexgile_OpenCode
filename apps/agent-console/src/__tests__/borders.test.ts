/** What holds for all code of the Console: one way to the Runtime, nothing from another host, and nothing that its policy refuses. */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { currentRoutesText, ROUTES_FILE } from '../../scripts/api-routes.ts'
import { startSize } from '../../scripts/size-budget.ts'
import { API_ROUTES } from '../api/routes.ts'
import { type AreaOfMe, areaToStartIn, beginsAtWork, isInNavigation, maySee, PAGE_GROUPS, PAGES, seesAllRuns } from '../pages/index.ts'

const SRC = join(import.meta.dir, '..')
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.(?:tsx?|css|html)$/.test(file) && !file.includes('__tests__'))
  .map((file) => ({ file: file.replaceAll('\\', '/'), text: readFileSync(join(SRC, file), 'utf8') }))
/** Where something stands, without the comments. */
const placesOf = (what: RegExp, except: string[] = []): string[] =>
  files.filter(({ file, text }) => !except.includes(file) && what.test(text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''))).map(({ file }) => file)

test('the routes are those of the API of the Runtime; if not: bun run api', () => {
  expect(readFileSync(ROUTES_FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(currentRoutesText())
})

test('only the client asks the Runtime', () => {
  // the page of people without an account has a client of its own: it loads nothing of the Console, and sends no session
  expect(placesOf(/\bfetch\s*\(|XMLHttpRequest|EventSource|WebSocket|sendBeacon/, ['api/client.ts', 'window/api.ts'])).toEqual([])
})

test('nothing comes from another host, and nothing is written into a document that its policy refuses', () => {
  expect(placesOf(/(?:https?:)?\/\/[a-z0-9-]+\.[a-z]{2,}/i)).toEqual([])
  expect(placesOf(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|\sstyle=["']/)).toEqual([])
})

test('one voice reads out what became of something, and a box that is hidden or new with its sentence never has to', () => {
  // The second one stands in a dialog, which shuts the voice off, and is never empty
  expect(placesOf(/role="(?:status|log)"|aria-live|<output/, ['ui/Voice.tsx', 'agents/pages/StopButton.tsx'])).toEqual([])
  const count = (file: string, what: RegExp): number => files.find((one) => one.file === file)!.text.match(what)?.length ?? 0
  expect([count('ui/Voice.tsx', /<div role="status"/g), count('agents/pages/StopButton.tsx', /aria-live/g), count('agents/pages/StopButton.tsx', /aria-live="polite" className="space-y-1 text-label"/g)]).toEqual([1, 1, 1])
})

test('a dialog opens in one way, which keeps Chromium from reading out again what went wrong behind it', () => {
  expect(placesOf(/\bshowModal\b/)).toEqual(['ui/open-dialog.ts'])
})

test('a part of a page that takes the focus from a part that goes away waits until a screen reader knows it', () => {
  // The first is the question itself, which stands in `Lingers`. The second opens with its page. The others open below the choice or the button that had the focus, which stays
  const takes = placesOf(/\bautoFocus\b/, ['ui/Question.tsx', 'shell/Restored.tsx', 'runs/pages/FilterForms.tsx', 'chat/pages/AnswerButtons.tsx']).toSorted()
  expect(takes).toEqual(['came-back/pages/CameBackList.tsx', 'case-tests/sets/SetPage.tsx', 'channels/pages/UndoLink.tsx', 'chat/pages/SummaryWindow.tsx', 'documents/pages/DocumentPage.tsx', 'identities/pages/OneEntry.tsx', 'inbox/pages/AskedOutside.tsx', 'keys/pages/MakeKey.tsx', 'keys/pages/OneKey.tsx', 'knowledge/pages/FromTheMap.tsx', 'people/pages/SayOf.tsx', 'promises/pages/PromiseList.tsx', 'quality/rounds/RoundPage.tsx', 'rechecks/RecheckPage.tsx', 'requests/pages/MayHaveAsked.tsx', 'systems/pages/AccountState.tsx'])
  expect(takes.filter((file) => !placesOf(/<Lingers isShown/).includes(file))).toEqual([])
  expect(placesOf(/(?<!\w)<Question\b/).filter((file) => !takes.includes(file))).toEqual([])
})

test('the document has the two places that the Runtime writes into', () => {
  const { text } = files.find(({ file }) => file === 'index.html')!
  expect(text).toContain('<base href="/">')
  expect(text).toContain('<meta name="runtime-build" content="">')
  expect(text).not.toMatch(/<script(?![^>]* src=)|<style/)
})

test('the pages of a group stand together, in the order of the groups', () => {
  expect(PAGES.map(({ group }) => group).filter((group, at, all) => group !== all[at - 1])).toEqual([...PAGE_GROUPS])
  const of = (group: string) => PAGES.filter((page) => page.group === group && !page.isByLink).map(({ path }) => path)
  expect(of('work').slice(0, 3)).toEqual(['overview', 'inbox', 'runs'])
  expect(of('knowledge')).toEqual(['knowledge-bases', 'files', 'pages', 'memory'])
  expect(of('setUp').slice(-2)).toEqual(['access', 'new-parts'])
})

test('each page has an address of its own, and shows for the roles that may ask for what is on it', async () => {
  expect(new Set(PAGES.map(({ path }) => path)).size).toBe(PAGES.length)
  for (const page of PAGES) {
    expect(page.path).toMatch(/^[a-z]+(?:-[a-z]+)*$/)
    expect(typeof (await page.load())).toBe('function')
    const roles = API_ROUTES[page.needs].roles!
    for (const role of ['builder', 'approver', 'operator', 'auditor', 'administrator', 'finance-lead']) expect([page.path, role, maySee(page, [role])]).toEqual([page.path, role, roles.includes(role) || roles.includes('*')])
    expect(maySee(page, [])).toBe(false)
  }
  const shown = (roles: string[], sees: AreaOfMe['sees']) => PAGES.filter((page) => isInNavigation(page, { roles, sees })).map(({ path }) => path)
  const [all, none] = [{ starts: true, runs: true, studio: true, help: true }, { starts: false, runs: false }]
  expect(shown(['auditor', 'finance-lead'], all)).toEqual(PAGES.filter((page) => page.feature === undefined && maySee(page, ['auditor'])).map(({ path }) => path))
  expect(shown(['employee'], all)).toEqual(['inbox', 'runs', 'starts', 'tools', 'sources', 'pages'])
  expect(shown(['employee'], { starts: false, runs: true })).toEqual(['inbox', 'runs', 'tools', 'sources', 'pages'])
  expect(shown(['finance-lead'], none)).toEqual(['inbox', 'tools', 'sources', 'pages'])
  const page = { needs: 'area.get', feature: 'sealed_box' } as const
  const at = (features?: AreaOfMe['features'], roles = ['auditor']) => isInNavigation(page, { roles, sees: all, features })
  expect([at(), at([]), at(['files']), at(['files', 'sealed_box']), at(['sealed_box'], [])]).toEqual([false, false, false, true, false])
  // whoever was told of one finds the alerts too, and nobody whose area has none
  const alerts = PAGES.find(({ path }) => path === 'alerts')!
  const told = (is: boolean | undefined, features: AreaOfMe['features'] = ['alerts']) => isInNavigation(alerts, { roles: ['finance-lead'], sees: { ...all, alerts: is }, features })
  expect([told(true), told(false), told(undefined), told(true, [])]).toEqual([true, false, false, false])
  // an administrator sees the page "Studio" where the settings file has it
  expect([undefined, true].map((studio) => shown(['administrator'], { ...none, studio }).includes('studio'))).toEqual([false, true])
  // and whoever administers or audits one that Nexgile runs finds who of its support may look inside
  expect([undefined, true].map((help) => shown(['administrator'], { ...none, help }).includes('help'))).toEqual([false, true])
  expect([seesAllRuns(['finance-lead']), seesAllRuns(['finance-lead', 'approver']), seesAllRuns([])]).toEqual([false, true, false])
})

test('the size of a start: the document, its code with what that needs, the styles, the texts of one language, and the largest page', () => {
  const chunk = (code: string, more: object = {}) => ({ type: 'chunk' as const, code, imports: [], isEntry: false, isDynamicEntry: false, ...more })
  const random = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('hex')
  const [entry, shared, small, large, css] = [2000, 1000, 100, 3000, 500].map(random) as [string, string, string, string, string]
  const alone = startSize({ 'index.html': { type: 'asset', source: '' }, 'a.js': chunk(entry, { isEntry: true }) }).bytes
  const all = startSize({
    'index.html': { type: 'asset', source: '' },
    'a.js': chunk(entry, { isEntry: true, imports: ['shared.js'], viteMetadata: { importedCss: new Set(['a.css']) } }),
    'shared.js': chunk(shared),
    'a.css': { type: 'asset', source: css },
    'small.js': chunk(small, { isDynamicEntry: true, imports: ['shared.js'] }),
    'large.js': chunk(large, { isDynamicEntry: true, imports: ['shared.js', 'a.js'] }),
  })
  expect(all.page).toBe('large.js')
  // hexadecimal digits of random bytes shrink to a little more than half
  expect(all.bytes - alone).toBeGreaterThan(4500)
  expect(all.bytes - alone).toBeLessThan(5600)
  // the longer one of two languages counts beside the page, however long it is
  const texts = { 'en.js': chunk(random(3500), { isDynamicEntry: true, facadeModuleId: '/src/i18n/locales/en.json?start&late' }), 'de.js': chunk(random(4000), { isDynamicEntry: true, facadeModuleId: 'C:\\src\\i18n\\locales\\de.json?start&late' }) }
  const withTexts = startSize({ 'index.html': { type: 'asset', source: '' }, 'a.js': chunk(entry, { isEntry: true }), 'large.js': chunk(large, { isDynamicEntry: true }), ...texts })
  expect(withTexts.page).toBe('large.js')
  expect(withTexts.bytes - alone).toBeGreaterThan(7000)
  expect(withTexts.bytes - alone).toBeLessThan(8400)
  // the late texts count with a page that names one of them, and the title of a page in the navigation is none
  const late = { 'de-late.js': chunk(random(2000), { isDynamicEntry: true, facadeModuleId: '/src/i18n/locales/de.json?budgets&late' }), 'de-more.js': chunk(random(9000), { isDynamicEntry: true, facadeModuleId: '/src/i18n/locales/de.json?models&late' }) }
  const withPage = (code: string) => startSize({ 'index.html': { type: 'asset', source: '' }, 'a.js': chunk(entry, { isEntry: true }), 'large.js': chunk(large, { isDynamicEntry: true }), 'late.js': chunk(random(2000) + code, { isDynamicEntry: true }), ...texts, ...late })
  expect(withPage('t("budgets.title")')).toEqual(withTexts)
  expect(withPage('t("budgets.new")').page).toBe('late.js')
  expect(withPage('t("budgets.new")').bytes - withTexts.bytes).toBeGreaterThan(900)
  expect(withPage('t(`budgets.${more}`)').page).toBe('late.js')
  // an event of the record that is called like a text
  expect(withPage('case "models.called":')).toEqual(withTexts)
})

test('the pages for employees: a start, their frame, its texts, and the largest page that opens in it', () => {
  const chunk = (code: string, more: object = {}) => ({ type: 'chunk' as const, code, imports: [], isEntry: false, isDynamicEntry: false, ...more })
  const random = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('hex')
  const files = {
    'index.html': { type: 'asset' as const, source: '' },
    'a.js': chunk(random(2000), { isEntry: true }),
    'console.js': chunk(random(9000), { isDynamicEntry: true }),
    'chat.js': chunk(random(3000), { isDynamicEntry: true, imports: ['shared.js'] }),
    'cases.js': chunk(random(1000), { isDynamicEntry: true, imports: ['shared.js'] }),
    'shared.js': chunk(random(500)),
  }
  const alone = startSize({ 'index.html': files['index.html'], 'a.js': files['a.js'] }).bytes
  expect(startSize(files)).toMatchObject({ page: 'console.js', work: null })
  const frame = chunk(`${random(1500)} t("work.about.alone")`, { isDynamicEntry: true, facadeModuleId: '/src/work/WorkApp.tsx', dynamicImports: ['chat.js', 'cases.js'], imports: ['shared.js'] })
  const texts = { 'de-work.js': chunk(random(800), { isDynamicEntry: true, facadeModuleId: '/src/i18n/locales/de.json?work&late' }) }
  const { page, work } = startSize({ ...files, ...texts, 'work.js': frame })
  // a page of the Console is none of theirs, however large it is
  expect([page, work!.name]).toEqual(['console.js', 'chat.js'])
  // 3,000 + 500 + 1,500 + 800 random bytes, and what stands in both only once
  expect(work!.bytes - alone).toBeGreaterThan(6000)
  expect(work!.bytes - alone).toBeLessThan(7600)
  // what comes after a page stands there is no part of a start
  const catalogue = (file: string) => ({ ...files, 'more.js': chunk(random(30_000), { isDynamicEntry: true, facadeModuleId: `/packages/agent-connectors/src/catalogue/files/${file}.ts` }) })
  expect([startSize(catalogue('summaries')).page, startSize(catalogue('systems')).page]).toEqual(['console.js', 'more.js'])
  // one that opens there alone counts there, and one that the Console opens too counts in both
  const huge = { 'cases.js': chunk(random(20_000), { isDynamicEntry: true }) }
  const both = startSize({ ...files, ...texts, ...huge, 'work.js': frame })
  expect([both.page, both.work!.name]).toEqual(['console.js', 'cases.js'])
  const opened = startSize({ ...files, ...texts, ...huge, 'work.js': frame, 'a.js': { ...files['a.js'], dynamicImports: ['cases.js', 'console.js', 'work.js'] } })
  expect([opened.page, opened.work!.name]).toEqual(['cases.js', 'cases.js'])
})

test('who begins on the pages for employees: whoever has only roles that a package names, where people talk with agents', () => {
  const begins = (roles: string[], features: string[]) => beginsAtWork({ roles, features } as unknown as AreaOfMe)
  expect([begins(['employee'], ['chat']), begins(['employee', 'finance-lead'], ['files', 'chat'])]).toEqual([true, true])
  expect([begins(['employee'], ['files']), begins(['employee', 'approver'], ['chat'])]).toEqual([false, false])
  for (const role of ['administrator', 'operator', 'builder', 'approver', 'auditor']) expect([role, begins([role], ['chat'])]).toEqual([role, false])
})

test('whoever has work in one area begins there, also beside the area in which the host of the Runtime looks whether it works', () => {
  const [sales, finance, check] = [{ id: 'sales' }, { id: 'finance' }, { id: 'nexgile-check', isCheck: true as const }]
  expect(areaToStartIn([sales, check], null)).toBe(sales)
  expect(areaToStartIn([check], null)).toBe(check)
  expect(areaToStartIn([sales, finance, check], null)).toBeUndefined()
  expect(areaToStartIn([sales, finance, check], 'finance')).toBe(finance)
  expect(areaToStartIn([sales, check], 'nexgile-check')).toBe(check)
  expect(areaToStartIn([sales, check], 'gone')).toBe(sales)
  expect(areaToStartIn([], null)).toBeUndefined()
})
