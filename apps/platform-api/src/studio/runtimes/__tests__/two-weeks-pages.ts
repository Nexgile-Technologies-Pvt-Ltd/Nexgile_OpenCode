/**
 * The pages of `two-weeks.integration.ts` as people see them: a real browser opens the steps of the walk in the Console of the living Runtime and in Studio, as operator, builder and head of a unit
 * (END-2, #2212). Each page shows what the routes say, holds no serious accessibility finding, is not wider than its window, and writes no mistake into the log of the browser.
 */
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { until } from '../../../../../agent-runtime/src/__tests__/test-runs.ts'
import { CONSOLE_FOLDER } from '../../../../../agent-runtime/src/console.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import * as world from './real-world.ts'
import { ask, inStudio, NAMES, s } from './two-weeks.ts'

const ROOT = join(import.meta.dir, '../../../../../..')
const HOST = '127.0.0.1'

export interface Step {
  name: string
  /** Who opens it: Olga in the Console, or a person of the project in Studio. */
  who: 'olga' | 'owner' | 'editor' | 'viewer'
  path: string
  /** What stands on the page, as somebody reads it. */
  shows: readonly string[]
}

/** The windows in which each step is opened. */
const WINDOWS = {
  desk: { viewport: { width: 1440, height: 1000 }, colorScheme: 'light' },
  phone: { viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true },
} as const

let browser: Browser
let vite: ReturnType<typeof Bun.spawn> | undefined
let cache = ''
let doors: Array<ReturnType<typeof Bun.serve>> = []
let studioAt = ''
let who: Step['who'] = 'editor'

const withoutHop = (from: Headers, ...more: string[]): Headers => {
  const headers = new Headers(from)
  for (const name of ['host', 'connection', 'accept-encoding', 'content-encoding', 'content-length', 'transfer-encoding', 'strict-transport-security', ...more]) headers.delete(name)
  return headers
}
const bodyOf = async (request: Request) => (['GET', 'HEAD'].includes(request.method) ? {} : { body: await request.arrayBuffer() })

/** The browser signs in to nothing: two small servers in front of the programs say who asks. */
function openDoors(): string[] {
  const origin = new URL(world.c.baseUrl).origin
  const studio = Bun.serve({ port: 0, hostname: HOST, idleTimeout: 120, async fetch(request) {
    const { pathname, search } = new URL(request.url)
    const headers = withoutHop(request.headers)
    const person = world.c.members.A[who as 'owner' | 'editor' | 'viewer']
    for (const [name, value] of Object.entries(authHeaders(person, origin) as Record<string, string>)) headers.set(name, value)
    return world.app.fetch(`${world.c.baseUrl}${pathname}${search}`, { method: request.method, headers: Object.fromEntries(headers), redirect: 'manual', ...await bodyOf(request) })
  } })
  const inside = Bun.serve({ port: 0, hostname: HOST, idleTimeout: 120, async fetch(request) {
    const { pathname, search } = new URL(request.url)
    const headers = withoutHop(request.headers, 'cookie')
    for (const [name, value] of Object.entries(s.olga.headers)) headers.set(name, value)
    const answer = await fetch(`${s.there.program.url}${pathname}${search}`, { method: request.method, headers, redirect: 'manual', ...await bodyOf(request) })
    return new Response(answer.body, { status: answer.status, headers: withoutHop(answer.headers) })
  } })
  doors = [studio, inside]
  return doors.map(({ port }) => `http://${HOST}:${port}`)
}
const freePort = () => new Promise<number>((resolve) => {
  const server = createServer().listen(0, HOST, () => {
    const { port } = server.address() as { port: number }
    server.close(() => resolve(port))
  })
})

let consoleAt = ''
export async function openPages(): Promise<void> {
  // Without it the Runtime answers each of its pages "There is no such page", which says nothing of the reason
  if (!existsSync(join(CONSOLE_FOLDER, 'index.html'))) throw new Error('The Console is not built: bun run --cwd apps/agent-console build')
  const [platform, inside] = openDoors()
  consoleAt = inside!
  const port = await freePort()
  studioAt = `http://${HOST}:${port}`
  // with a cache of its own, because the web app may be served from this checkout already (`bun run local:dev`)
  cache = join(ROOT, 'apps/web/node_modules', `.vite-${crypto.randomUUID()}`)
  vite = Bun.spawn(['node', '--input-type=module', '-e', `await (await (await import('vite')).createServer({ cacheDir: ${JSON.stringify(cache)}, logLevel: 'error' })).listen()`], {
    cwd: join(ROOT, 'apps/web'), stdout: 'ignore', stderr: 'inherit',
    env: { ...process.env, NEXGILE_WEB_PORT: String(port), NEXGILE_WEB_HOST: HOST, NEXGILE_WEB_PLATFORM_URL: platform, VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true' },
  })
  await until('the web app is served', async () => (await fetch(studioAt).catch(() => null))?.ok === true, 60_000)
  browser = await (await import('@playwright/test')).chromium.launch()
}
export async function closePages(): Promise<void> {
  await browser?.close()
  vite?.kill()
  await vite?.exited
  if (cache !== '') await rm(cache, { recursive: true, force: true })
  for (const door of doors) await door.stop(true)
  doors = []
}

/** Serious and critical findings of axe, as `apps/agent-console/e2e/support/axe.ts` looks for them. It is written as text because this program does not know the types of a browser. */
const LOOK = `axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] }).then(({ violations }) =>
  violations.filter(({ impact }) => impact === 'serious' || impact === 'critical').flatMap(({ id, nodes }) => nodes.map(({ html }) => id + ': ' + html.slice(0, 200))))`
async function accessibility(page: Page, axe: string): Promise<string[]> {
  await page.evaluate(`${axe}\n;void 0`)
  return page.evaluate<string[]>(LOOK)
}

/** What is wrong with the headings by which somebody who listens goes through a page: it has one of the first level, and none stands two levels below the one before it. */
export function wrongHeadings(heard: string): string[] {
  const levels = [...heard.matchAll(/^\s*- '?heading (".*") \[level=(\d)\]/gm)].map(([, name, level]) => ({ name, level: Number(level) }))
  const first = levels.filter(({ level }) => level === 1).length
  return [
    ...(first === 1 ? [] : [`it has ${first} headings of the first level`]),
    ...levels.flatMap(({ name, level }, index) => (index > 0 && level > levels[index - 1]!.level + 1 ? [`the heading ${name} of level ${level} comes after one of level ${levels[index - 1]!.level}`] : [])),
  ]
}

const addressOf = (step: Step) => `${step.who === 'olga' ? consoleAt : studioAt}${step.path}`
const textOf = async (page: Page) => (await page.locator('main').allInnerTexts()).join(' ').replace(/\s+/g, ' ')
let isWarm = false
/** The first look at a page of Studio has Vite put its libraries together. That can take a minute and loads the page again, and what the browser writes meanwhile is no mistake. */
async function warm(steps: readonly Step[]): Promise<void> {
  const page = await browser.newPage()
  for (const step of steps.filter(({ who: one }) => one !== 'olga')) {
    who = step.who
    await page.goto(addressOf(step), { waitUntil: 'domcontentloaded', timeout: 180_000 })
    await until(`${step.name} is there`, async () => (await textOf(page).catch(() => '')).length > 40, 120_000)
  }
  await page.close()
  isWarm = true
}

/** Opens each step in each window. Returns what is not right, with the step and the window; nothing when all is. */
export async function walk(steps: readonly Step[]): Promise<string[]> {
  const axe = await Bun.file(join(ROOT, 'node_modules/axe-core/axe.min.js')).text()
  const wrong: string[] = []
  if (!isWarm) await warm(steps)
  for (const [window, options] of Object.entries(WINDOWS)) {
    const context = await browser.newContext({ ...options, locale: 'en-GB', timezoneId: 'Europe/Berlin', reducedMotion: 'reduce' })
    const page = await context.newPage()
    await page.clock.install({ time: world.w.clock.now })
    let at = ''
    const say = (what: string) => void wrong.push(`${at}: ${what}`)
    page.on('console', (message) => { if (message.type() === 'error') say(`the browser wrote: ${message.text().slice(0, 300)}`) })
    page.on('pageerror', (error) => say(`the page broke: ${String(error).slice(0, 300)}`))
    for (const step of steps) {
      at = `${step.name}, ${window}`
      who = step.who
      await page.goto(addressOf(step), { waitUntil: 'domcontentloaded' })
      const missing = async () => {
        const shown = await textOf(page)
        // the frame of the page is there before its content
        const waits = shown.length < 40 || /(Loading|Reading|Counting)[^.…]{0,40}…/.test(shown)
        return waits ? step.shows.concat('its content') : step.shows.filter((one) => !shown.includes(one))
      }
      await until('all of it is there', async () => (await missing()).length === 0, 30_000).catch(async () => say(`it does not show ${JSON.stringify(await missing())}`))
      const wider = await page.evaluate<number>('document.documentElement.scrollWidth - innerWidth')
      if (wider > 0) say(`it is ${wider} pixels wider than the window`)
      for (const one of await accessibility(page, axe)) say(one)
      const heard = await page.locator('main').first().ariaSnapshot()
      for (const one of wrongHeadings(heard)) say(one)
      if (!process.env.TWO_WEEKS_PICTURES) continue
      // the picture, and in words what a screen reader finds there, in its order
      const file = join(process.env.TWO_WEEKS_PICTURES, `${step.name}.${window}`.replaceAll(/[^\w.]+/g, '-'))
      await page.screenshot({ path: `${file}.png`, fullPage: true })
      await Bun.write(`${file}.txt`, heard)
    }
    await context.close()
  }
  return wrong
}

/**
 * The steps from the numbers to the finding that is closed, and the page of a head of a unit. `state` is how the findings of both agents stand now, as their page says it, and `release` the one in use.
 */
export async function stepsOfWalk(state: string, release: string): Promise<Step[]> {
  const org = world.c.orgA
  const [studio, inside] = [`/o/${org.slug}/studio`, '/areas/finance']
  const project = `${studio}/projects/${world.project}`
  const { body: { findings } } = await world.w.call(world.c.members.A.viewer, 'GET', `/api/v1/orgs/${org.id}/studio/findings?state=new,back,seen,working,repaired,dismissed`)
  const { runs } = await ask(s.olga, 'GET', '/runs/numbers?last=7d')
  const { agents } = await ask(s.olga, 'GET', '/quality')
  const { entries: [alert] } = await ask(s.olga, 'GET', '/told-alerts?alert=bad-work')
  const { rounds: [{ id: roundId }] } = await ask(s.olga, 'GET', '/quality/rounds')
  const { round } = await ask(s.olga, 'GET', `/quality/rounds/${roundId}`)
  const { sets: [cases] } = await ask(s.olga, 'GET', '/case-sets')
  const { sets: [set] } = await inStudio('GET', '/tests')
  const names = Object.values(NAMES)
  const [letters, complaints] = ['Answers letters', 'Answers complaints']
  return [
    { name: '1 the numbers above the runs', who: 'olga', path: `${inside}/runs`, shows: ['List of runs', `${runs} runs`] },
    { name: '1 the page Quality', who: 'olga', path: `${inside}/quality`, shows: [letters, complaints, ...agents.map(({ average }: Record<string, any>) => average.toFixed(1))] },
    { name: '2 the alert', who: 'olga', path: `${inside}/alerts/${alert.id}`, shows: ['“Takes the amount of the right page” found something critical', `How often ${alert.found.findings}`] },
    { name: '3 the findings of all agents', who: 'viewer', path: `${studio}/findings`, shows: [letters, complaints] },
    ...names.map((name): Step => ({ name: `3 ${name}`, who: 'viewer', path: `${studio}/findings/${world.project}/${findings.find((one: Record<string, any>) => one.name === name).id}`, shows: [name, state, 'critical', 'took the change over into the branch “blue-form”'] })),
    { name: '4 the round of 200', who: 'olga', path: `${inside}/quality/rounds/${roundId}`, shows: [round.name, `All ${round.judged} judged`, `${round.low} with a low mark · ${round.critical} critical`] },
    { name: '5 the runs that became tests', who: 'olga', path: `${inside}/quality/test-sets/${cases.id}`, shows: [cases.name, '60 are tests', 'Otto Personenname agreed'] },
    { name: '5 the tests in Studio', who: 'editor', path: `${project}/tests?set=${set.id}`, shows: [set.title, '60 rows', 'Decided (60)'] },
    { name: '6 the proposals', who: 'editor', path: `${project}/tests?page=improve`, shows: ['What goes wrong most', `${letters} Every day, at most $20 a month`] },
    { name: '7 the versions', who: 'editor', path: `${project}/versions`, shows: [`Version ${s.repairedIn}`] },
    { name: '7 the releases', who: 'owner', path: `${project}/releases`, shows: [`The last release for the real work is ${release}`] },
    { name: '8 what became of the findings', who: 'owner', path: `${studio}/findings/report`, shows: [`found ${findings.length}`, `${names.length} of them critical`] },
  ]
}
