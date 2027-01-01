/**
 * A made-up large company for the walk of its administrator (FIN-3, #2089): two units with their own people, two real Runtimes that belong to
 * them, content rules for all and stricter ones for one unit, and a private project whose release a build server sent.
 *
 * | Who | In Studio | In the Console of both Runtimes |
 * | --- | --- | --- |
 * | Olivia | owner; answers for data protection | nobody |
 * | Adam | admin | administrator |
 * | Mia | editor, looks after Europe | nobody at first: Adam makes her somebody who approves refunds |
 * | Eddie | editor, looks after the Americas | nobody |
 * | Victor | viewer | auditor |
 */
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import type { StudioRelease, StudioUnitDetail, StudioUnitRuleSet } from '@nexgile/platform-client'
import type { TestOrg } from '../../support/fixtures.ts'
import { REPO_ROOT } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import { signedRules } from './content-rules.ts'
import { example, makeProject, runnableExample, type TextFile } from './projects.ts'
import { ADMIN, approveAll, as, EDITOR, makeKey, numbered } from './releases.ts'
import { startProgram, type RuntimeProgram } from './runtime-program.ts'

export { ADMIN, EDITOR }
export const OWNER = 'owner@acme.test', FINANCE = 'member@acme.test', AUDITOR = 'viewer@acme.test'

export interface Place {
  /** The area in its Runtime, such as `kiel`. */
  area: string
  runtimeId: string
  /** Of its Console. */
  address: string
  signIn: string
  program: RuntimeProgram
  /** A deed of apps/agent-runtime/src/__tests__/company-runtime-program.ts. */
  tell<T = any>(deed: string, input?: object): Promise<T>
}
export interface Company {
  europe: StudioUnitDetail['unit']
  americas: StudioUnitDetail['unit']
  /** Refunds: of the whole organisation, for the people of its list only: Mia, Adam and Olivia. */
  project: { id: string }
  /** Eddie's, of the Americas. */
  complaints: { id: string }
  kiel: Place
  austin: Place
  close(): Promise<void>
}

/** The title of the private project. Nothing else has these words, so whoever may not see it can be tested for them. */
export const PRIVATE = 'Letters with refunds'
export const NO_RULES: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }

/** `talks`: people also talk with an agent in both places, and a server of the company is asked about what leaves. `judges`: a model says which rules in words a text breaks and to
 * which topics it belongs: a made-up one that knows these words, or with an `address` a real one. */
export interface Has {
  talks?: boolean
  judges?: { rules: Record<string, string>; topics: Record<string, readonly string[]>; address?: string; model?: string }
}
async function openPlace(request: APIRequestContext, org: TestOrg, what: { area: string; name: string; timeZone: string; publicKey: string; unitId: string; keepsBack?: string[] } & Has): Promise<Place> {
  const client = platformClient(request)
  const { runtime, pairing } = await client.call('studio.runtimes.create', { params: { orgId: org.id }, body: { name: what.name } })
  await client.call('studio.units.placeRuntime', { params: { orgId: org.id, runtimeId: runtime.id }, body: { unitId: what.unitId, was: null } })
  const program = startProgram('company-runtime-program.ts', [JSON.stringify({ ...what, studio: stack.api, code: pairing.code })])
  const { address, signIn } = JSON.parse(await program.says('ready')) as { address: string; signIn: string }
  return { area: what.area, runtimeId: runtime.id, address, signIn, program, tell: (deed, input = {}) => program.does(deed, input) }
}

/** `page` is the owner's. The other people are members already. */
export async function foundCompany(page: Page, org: TestOrg, people: Record<'eddie' | 'mia' | 'adam' | 'victor', string>, has: Has = {}): Promise<Company> {
  const client = platformClient(page.request)
  const at = { orgId: org.id }
  const unit = async (name: string, manager: string) => {
    const { unit: made } = await client.call('studio.units.create', { params: at, body: { name, parentId: null } })
    await client.call('studio.units.addPerson', { params: { ...at, unitId: made.id }, body: { kind: 'person', id: manager, may: 'manage' } })
    return made
  }
  const [europe, americas] = [await unit('Europe', people.mia), await unit('Americas', people.eddie)]
  // the auditor looks at both, and changes nothing
  for (const { id } of [europe, americas]) await client.call('studio.units.addPerson', { params: { ...at, unitId: id }, body: { kind: 'person', id: people.victor, may: 'look' } })
  await client.call('studio.units.setRules', { params: { ...at, place: europe.id }, body: { rules: { ...NO_RULES, monthUsd: '50', content: [{ kind: 'iban', place: 'to_model', rule: 'hide' }] }, was: 0 } })
  await makeKey(page.request, org, 'Key of Nordwerk')
  await signedRules(page, org, { content: { own: [{ name: 'Projects', words: ['Bluebird'] }], places: { to_model: { name: 'hide', card: 'hide' } } } })
  const { key } = await client.call('studio.signing.get', { params: at })
  const publicKey = key!.publicKey
  const places: Place[] = []
  try {
    places.push(await openPlace(page.request, org, { area: 'kiel', name: 'Kiel', timeZone: 'Europe/Berlin', publicKey, unitId: europe.id, ...has }))
    places.push(await openPlace(page.request, org, { area: 'austin', name: 'Austin', timeZone: 'America/Chicago', publicKey, unitId: americas.id, keepsBack: ['quality'], ...has }))
    const [kiel, austin] = places as [Place, Place]
    const project = await as(FINANCE, async (mia) => {
      const made = await platformClient(mia).call('studio.projects.create', { params: at, body: { title: PRIVATE, files: numbered(runnableExample('refund'), '1.0.0') } })
      await platformClient(mia).call('studio.access.open', { params: { ...at, projectId: made.id }, body: { access: 'people', was: 'everyone' } })
      // whoever wrote it cannot release it: Adam looks at it, and the Owner signs
      const { id: olivia } = (await client.call('me.get', {})).user
      for (const [id, may] of [[people.adam, 'release'], [olivia, 'manage']] as const) await platformClient(mia).call('studio.access.add', { params: { ...at, projectId: made.id }, body: { kind: 'person', id, may } })
      return made
    })
    // both units run it, so it belongs to the whole organisation, and stays for the people of its list
    await client.call('studio.units.placeProject', { params: { ...at, projectId: project.id }, body: { unitId: null, was: europe.id } })
    await as(ADMIN, (admin) => approveAll(org, project, [admin, page.request]))
    const complaints = await as(EDITOR, (eddie) => makeProject(eddie, org, 'Complaints', example('helpdesk')))
    return { europe, americas, project, complaints, kiel, austin, close: async () => void (await Promise.all(places.map(({ program }) => program.close()))) }
  } catch (err) {
    await Promise.all(places.map(({ program }) => program.close()))
    throw err
  }
}

/** What the build server of the company does with a version of the package: the ready script that Studio gives, with a token of Mia. */
export async function sendBuild(org: TestOrg, project: { id: string }, token: string, files: readonly TextFile[], number: number, message: string, more: Record<string, string> = {}): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'build-'))
  try {
    for (const { path, content } of files) {
      await mkdir(dirname(join(folder, 'package', path)), { recursive: true })
      await writeFile(join(folder, 'package', path), content)
    }
    const script = join(REPO_ROOT, 'packages/platform-client/build-server/send-to-studio.sh')
    const { stdout } = await promisify(execFile)('sh', [script, 'package', String(number), message], {
      cwd: folder, timeout: 240_000,
      env: { ...process.env, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', STUDIO_URL: `${stack.api}/api/v1/orgs/${org.id}/studio`, STUDIO_PROJECT: project.id, STUDIO_TOKEN: token, ...more },
    })
    return stdout
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
/** A build becomes a release for real work: the build server asks, Adam approves, and Olivia signs. */
export async function releaseBuild(page: Page, org: TestOrg, { project }: Pick<Company, 'project'>, { token, version, number, message, base }: { token: string; version: string; number: number; message: string; base?: number }): Promise<StudioRelease> {
  await sendBuild(org, project, token, numbered(runnableExample('refund'), version), number, message, { STUDIO_RUNTIME: 'Kiel', STUDIO_AREA: 'try-out', ...(base && { STUDIO_BASE: String(base) }) })
  const client = platformClient(page.request)
  const of = { orgId: org.id, projectId: project.id }
  const { releases: [asked] } = await client.call('studio.releases.list', { params: of, query: {} })
  const at = { params: { ...of, releaseId: asked!.id } }
  const { report } = await client.call('studio.releases.get', at)
  await as(ADMIN, (admin) => platformClient(admin).call('studio.releases.approve', { ...at, body: { words: `I looked at ${version}, and at its tests.`, report: report!.id } }))
  const { key } = await client.call('studio.signing.get', { params: { orgId: org.id } })
  return client.call('studio.releases.sign', { ...at, body: { keyId: key!.id } })
}
export const tokenOf = async (person: APIRequestContext, org: TestOrg, name: string): Promise<string> =>
  (await platformClient(person).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name, scopes: ['studio:read', 'studio:write', 'studio:release'], expiresInDays: 30 } })).token

/** Somebody signs in at the Console of a place, over its sign-in service, which lists the people. */
export async function openConsole(browser: Browser, place: Place, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto(`${place.address}/`)
  await page.getByRole('button', { name: /sign in/i }).or(page.getByRole('link', { name: /sign in/i })).first().click()
  await page.getByText(name).first().click()
  await page.waitForURL(`${place.address}/**`)
  // The start goes on to a page of an area by itself, and Firefox gives up a `goto` that begins before that
  await page.getByRole('heading', { level: 1 }).first().waitFor()
  return page
}
