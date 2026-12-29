/** Projects that go from one organisation to others (LIB-4), for the browser tests: the switch, a project that is ready to go, and the person at Nexgile who checks. */
import { randomBytes } from 'node:crypto'
import { expect, type APIRequestContext } from '@playwright/test'
import type { ReadyId } from '@nexgile/agent-spec/app-store'
import type { StudioGivingProject, StudioGivingSend, StudioStoreEntry } from '@nexgile/platform-client'
import { setFlag } from '../../support/admin.ts'
import { deleteOrg, type TestOrg } from '../../support/fixtures.ts'
import { recordOrg, signedInRequestContext } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import { closeStudio, openStudio, setGaps, type StudioOrg } from './studio.ts'
import { save } from './releases.ts'

/** Named by STUDIO_GIVEN_CHECKERS of infra/.env.example. */
export const CHECKER = 'operator@nexgile.test'

/** `studio.given_projects`, beside Studio and `studio.gaps.lib`. */
export async function setGiven(request: APIRequestContext, org: StudioOrg, on: boolean): Promise<void> {
  if (on) await setGaps(request, org, 'lib', true)
  await setFlag('studio.given_projects', on ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags['studio.given_projects'], { timeout: 30_000 }).toBe(on)
  if (!on) await setGaps(request, org, 'lib', false)
}

/** One of the ready projects as a project of the organisation, approved in its own store. `change`: what is different in its files. */
export async function inOwnStore(request: APIRequestContext, org: StudioOrg, { ready = 'incoming-claims', title = 'Claims at the harbour', change }: { ready?: ReadyId; title?: string; change?: Parameters<typeof save>[3] } = {}): Promise<{ entry: StudioStoreEntry; projectId: string }> {
  const client = platformClient(request)
  const params = { orgId: org.id }
  const { id: projectId } = await client.call('studio.store.use', { params, body: { from: { ready }, title } })
  if (change) await save(request, org, { id: projectId }, change)
  return { projectId, entry: await approvedVersion(request, org, projectId, { title }) }
}

/** The newest state of a project as the next approved version of the own store. */
export async function approvedVersion(request: APIRequestContext, org: StudioOrg, projectId: string, { title = 'Claims at the harbour', description = 'Reads what a customer writes after an accident and says who should look at it.', entryId, note = '' }: { title?: string; description?: string; entryId?: string; note?: string } = {}): Promise<StudioStoreEntry> {
  const client = platformClient(request)
  const params = { orgId: org.id }
  const { version } = await client.call('studio.projects.get', { params: { ...params, projectId } })
  const put = await client.call('studio.store.putIn', { params, body: { projectId, version, title, description, area: 'operations', note, ...(entryId !== undefined && { entryId }) } })
  return client.call('studio.store.decide', { params: { ...params, entryId: put.id, number: put.open!.number }, body: { decision: 'approve' } })
}

export async function sendToNexgile(request: APIRequestContext, org: StudioOrg, entry: StudioStoreEntry, more: Partial<StudioGivingSend> = {}): Promise<StudioGivingProject> {
  const client = platformClient(request)
  const params = { orgId: org.id }
  await client.call('studio.giving.allow', { params, body: { allowed: true } })
  return client.call('studio.giving.send', { params, body: { entryId: entry.id, number: entry.newest!.number, industry: 'insurance', licence: 'MIT', confirmed: true, ...more } })
}

/** What the person at Nexgile who checks does, without their page. */
export async function asChecker<T>(act: (client: ReturnType<typeof platformClient>) => Promise<T>): Promise<T> {
  const { request } = await signedInRequestContext(CHECKER)
  try {
    return await act(platformClient(request))
  } finally {
    await request.dispose()
  }
}
export const saysYes = (givenId: string, number = 1) => asChecker((client) => client.call('me.given.decide', { params: { givenId, number }, body: { decision: 'approve' } }))

/** A project that everybody sees. */
export async function givenProject(request: APIRequestContext, org: StudioOrg, options: Parameters<typeof inOwnStore>[2] = {}, more: Partial<StudioGivingSend> = {}): Promise<{ givenId: string; entry: StudioStoreEntry; projectId: string }> {
  const { entry, projectId } = await inOwnStore(request, org, options)
  const { id } = await sendToNexgile(request, org, entry, more)
  await saysYes(id)
  return { givenId: id, entry, projectId }
}

/** Another organisation with the same switches on, of somebody else. */
export async function otherOrg(email = 'owner@globex.test'): Promise<{ org: TestOrg; request: APIRequestContext; close(): Promise<void> }> {
  const { request, user } = await signedInRequestContext(email)
  const slug = `other-${randomBytes(4).toString('hex')}`
  const { org: { id, name } } = await platformClient(request).call('orgs.create', { body: { name: `Other ${slug.slice(-4)}`, slug } })
  const org: TestOrg = { id, slug, name, owner: { email, userId: user.id } }
  recordOrg(org)
  await openStudio(request, org)
  await setGiven(request, org, true)
  return {
    org, request,
    async close() {
      await setGiven(request, org, false).catch(() => {})
      await closeStudio(request, org).catch(() => {})
      await deleteOrg(org)
      await request.dispose()
    },
  }
}
