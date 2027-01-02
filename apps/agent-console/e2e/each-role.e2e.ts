/**
 * A button that stands there may be pressed: places where a click changes something (`support/buttons.ts`) are opened by somebody who has one role and no other,
 * for whom the route behind the button is not. Then the button is not there, or it says that it is for somebody else, and the page says what it is as always.
 *
 * Each part of the Console has a line or two in `ONE_OF_EACH`. With `NEXGILE_E2E_EACH_ROLE=all` every button is opened with every role that its route is not for. Those are
 * 1,300 openings, which take an hour with four windows (docs/agents/console.md, "A new page").
 */
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import { API_ROUTES } from '../src/api/routes.ts'
import { ROLES } from '../src/shell/SignedInAs.tsx'
import { type Bench, expect, test } from './support/bench.ts'
import { BUTTONS } from './support/buttons.ts'

type Role = (typeof ROLES)[number]
type Roles = Record<string, string[]>
type Ask = (to: string, more?: { method?: string }) => Promise<unknown>
/** A page that has asked for nothing for so long, and has gone nowhere, waits for what does not come. */
const QUIET_MS = 3_000
/** Some ask again and again. */
const LONGEST_MS = 30_000

const ONE_OF_EACH: ReadonlyArray<readonly [button: string, role: Role]> = [
  ['runs that judges are to look at now', 'auditor'],
  ['a round of judging that is stopped', 'approver'],
  ['a part of the area that goes on', 'auditor'],
  ['a test out of a real case', 'builder'],
  ['what became of a lost result', 'approver'],
  ['the rules for harmful content that are saved', 'operator'],
  ['an action that is taken back', 'builder'],
  ['many runs that go on together', 'administrator'],
  ['a stop', 'builder'],
  ['code that may run in an area', 'operator'],
  ['a setting that gets a new value', 'auditor'],
  ['the test of a database before it is kept', 'operator'],
  ['a check of everything with a connection', 'operator'],
  ['the test of a model', 'builder'],
  ['a model that the list does not have', 'operator'],
  ['a workflow that is opened for programs beside its code', 'approver'],
  ['a chat program that is added', 'approver'],
  ['a new limit', 'operator'],
  ['a policy for programs that is made', 'auditor'],
  ['a policy for programs that gets a next version', 'operator'],
  ['a schedule that is started now', 'approver'],
  ['the alerts that are proposed', 'approver'],
  ['a report that goes out by itself', 'auditor'],
  ['a release that is activated', 'administrator'],
  ['a release from a file', 'administrator'],
  ['let the support look inside', 'auditor'],
  ['connect with Studio', 'approver'],
  ['no values in the traces', 'approver'],
  ['a memory service that is connected', 'operator'],
  ['an entry of a memory that is corrected', 'auditor'],
  ['a problem that somebody has seen', 'approver'],
  ['a domain whose people may be asked', 'builder'],
  ['an agent that is opened for people without an account', 'operator'],
  ['other limits for an agent for people without an account', 'operator'],
  ['who reads the pages of an area, and how much', 'builder'],
  ['a new knowledge base', 'approver'],
  ['the test of an index of the company', 'approver'],
]
const allowed = (name: string): readonly string[] | '*' | null => API_ROUTES[BUTTONS[name]!.route].roles as readonly string[] | '*' | null
const isFor = (name: string, role: Role): boolean => {
  const roles = allowed(name)
  return roles === null || roles === '*' || roles.includes(role)
}
const every = (): Array<readonly [string, Role]> => Object.keys(BUTTONS).filter((name) => !BUTTONS[name]!.isOfStranger).flatMap((name) => ROLES.filter((role) => !isFor(name, role)).map((role) => [name, role] as const))

/**
 * Everything that has to be there before the button can be pressed is made by somebody who may. They have this role alone from the moment at which their page opens.
 * What the test asks beside the page then comes from somebody else with the roles of before, and what it does there is done with them.
 */
async function withOneRole(bench: Bench, context: BrowserContext, role: Role, ask: (headers: Record<string, string>) => Promise<APIRequestContext>) {
  const people: Array<{ id: string; roles: Roles }> = []
  const own = ROLES as readonly string[]
  const become = async (isAlone: boolean): Promise<void> => {
    const of = people.flatMap(({ id, roles }) => Object.entries(roles).filter(([, its]) => its.length > 0).map(([area, its]) => ({ area, person: id, roles: isAlone ? [role, ...its.filter((one) => !own.includes(one))] : its })))
    await bench.tell('onlyRoles', { of })
  }
  const makers = Object.create(bench) as Bench
  makers.signInAs = async (of, name, roles, more) => {
    const made = await bench.signInAs(of, name, roles, more)
    people.push({ id: made.id, roles })
    return made
  }
  let isAlone = false
  /** When the page or the test has asked for something, or the page went somewhere. */
  let last = Infinity
  let since = Infinity
  let beside: Record<string, Ask> | null = null
  const { request } = context
  for (const way of ['get', 'post', 'put', 'patch', 'delete', 'fetch'] as const) {
    const asBefore = request[way].bind(request) as Ask
    const asked: Ask = async (to, more) => {
      last = Date.now()
      if (!isAlone) return asBefore(to, more)
      if (way !== 'get' && !(way === 'fetch' && (more?.method ?? 'GET') === 'GET')) {
        await become(false)
        try {
          return await asBefore(to, more)
        } finally {
          await become(true)
        }
      }
      if (beside === null) {
        const { cookie } = await bench.tell('person', { name: 'Somebody beside', roles: people.at(-1)?.roles ?? {} })
        beside = (await ask({ cookie: `${cookie.name}=${cookie.value}`, origin: new URL(bench.address).origin })) as unknown as Record<string, Ask>
      }
      return beside[way]!(to, more)
    }
    Object.assign(request, { [way]: asked })
  }
  const pages: Page[] = []
  const isQuiet = async (): Promise<null> => {
    while (pages.length === 0 || (Date.now() - last < QUIET_MS && Date.now() - since < LONGEST_MS)) await new Promise((done) => setTimeout(done, 200))
    return null
  }
  const newPage = context.newPage.bind(context)
  context.newPage = async () => {
    if (!isAlone) await become(true)
    isAlone = true
    const page = await newPage()
    pages.push(page)
    for (const moment of ['request', 'requestfinished', 'framenavigated'] as const) page.on(moment as 'request', () => (last = Date.now()))
    last = since = Date.now()
    return page
  }
  return { makers, pages, isQuiet }
}

for (const [name, role] of process.env.NEXGILE_E2E_EACH_ROLE === 'all' ? every() : ONE_OF_EACH)
  test(`${name}: nothing for somebody who is ${role} and no more`, async ({ bench, context, playwright }) => {
    expect(isFor(name, role), 'the route is for this role now, so the line is about nothing').toBe(false)
    const button = BUTTONS[name]!
    const { makers, pages, isQuiet } = await withOneRole(bench, context, role, (extraHTTPHeaders) => playwright.request.newContext({ extraHTTPHeaders }))
    const opened = await Promise.race([button.open(makers, context).catch(() => null), isQuiet()])
    const its = opened?.button()
    const isThere = its !== undefined && (await its.waitFor({ timeout: QUIET_MS }).then(() => its.isEnabled(), () => false))
    expect(isThere, `the button stands there, and its route is for ${(allowed(name) as readonly string[]).join(' or ')}`).toBe(false)
    // it did not come, and the page did
    await expect(pages.at(-1)!.getByRole('heading', { level: 1 })).toBeVisible()
  })
