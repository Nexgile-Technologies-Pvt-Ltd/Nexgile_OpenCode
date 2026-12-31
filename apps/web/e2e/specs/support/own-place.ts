/**
 * A space of the local stack's made-up Confluence (`infra/dev/fake-documents.ts`) for a test: one of its own, with an account
 * that may write in it and nowhere else, so that tests can run beside each other (SRC-17).
 */
import { randomUUID } from 'node:crypto'
import type { PublishTarget } from '@nexgile/platform-client'
import { stack } from '../../support/stack.ts'
import { clientOf, type SpecsTeam } from './specs-fixtures.ts'

const ADDRESS = 'https://fabrikam.atlassian.net/wiki'
const SCOPES = ['read:space:confluence', 'read:page:confluence', 'write:page:confluence', 'read:content-details:confluence', 'write:attachment:confluence']

/** Orders something of the made-up Confluence. */
async function order<T = Record<string, unknown>>(command: 'space' | 'page' | 'token' | 'fail', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

export interface PageThere {
  title: string
  body: string
  version: number
}

export async function ownPlace(name = 'Approved specs') {
  const tag = randomUUID().slice(0, 8)
  const [key, person, colleague] = [`E${tag}`.toUpperCase(), `publisher-${tag}@fabrikam.test`, `colleague-${tag}@fabrikam.test`]
  const token = `made-up-${randomUUID()}`
  const eyes = `made-up-${randomUUID()}`
  // only the two see the space, so the accounts of other tests do not have it in their check
  await order('space', { product: 'cloud', space: key, name, readers: [person, colleague] })
  const home = await order<{ id: string }>('page', { product: 'cloud', space: key, title: `Home of ${name} ${tag}` })
  await order('token', { product: 'cloud', token: eyes, person: colleague })
  const allow = (value: string, writes: string[] = [key]) => order('token', { product: 'cloud', token: value, person, scopes: SCOPES, writes })
  await allow(token)
  return {
    key,
    name,
    token,
    person,
    colleague,
    address: ADDRESS,
    home: home.id,
    allow,
    revoke: (value: string) => order('token', { product: 'cloud', token: value, revoke: true }),
    remove: (pageId: string) => order('page', { product: 'cloud', id: pageId, remove: true }),
    /** Somebody changes the text of a page there, and does not say why. */
    change: (url: string, body: string) => order('page', { product: 'cloud', id: /\/pages\/(\d+)/.exec(url)![1]!, body }),
    /** A page as a colleague without an account at Nexgile reads it; null when it is gone. */
    async page(url: string): Promise<PageThere | null> {
      const id = /\/pages\/(\d+)/.exec(url)?.[1]
      if (!id) throw new Error(`${url} is no address of a page`)
      const answer = await fetch(`${stack.fakeDocuments}/wiki/api/v2/pages/${id}?body-format=storage`, { headers: { 'x-fake-host': new URL(ADDRESS).host, authorization: `Basic ${btoa(`${colleague}:${eyes}`)}` } })
      if (answer.status === 404) return null
      if (!answer.ok) throw new Error(`the fake answered ${answer.status}`)
      const page = (await answer.json()) as { title: string; version: { number: number }; body: { storage: { value: string } } }
      return { title: page.title, body: page.body.storage.value, version: page.version.number }
    },
  }
}
export type Place = Awaited<ReturnType<typeof ownPlace>>

/** The folder of SharePoint to publish to, and the app that may write on its site, as `GET /_dev` lists them. */
export async function sharePointFolder(): Promise<{ tenant: string; folder: string; clientId: string; secret: string }> {
  const { sharepoint } = (await (await fetch(`${stack.fakeDocuments}/_dev`)).json()) as { sharepoint: { tenant: string; publishTo: string; apps: { publisher: { clientId: string; secret: string } } } }
  return { tenant: sharepoint.tenant, folder: sharepoint.publishTo, clientId: sharepoint.apps.publisher.clientId, secret: sharepoint.apps.publisher.secret }
}

/** The place added to the organisation and chosen by the project, through the API, for the tests that are not about that. */
export async function chosenPlace(team: SpecsTeam, projectId: string, place: Place, specs: 'all' | 'chosen' = 'all'): Promise<PublishTarget> {
  const client = clientOf(team)
  const { target } = await client.call('specs.publishTargets.create', {
    params: { orgId: team.orgId },
    body: { kind: 'confluence_cloud', name: `Wiki ${place.key}`, address: place.address, place: place.key, credential: { token: place.token } },
  }, { idempotencyKey: randomUUID() })
  await client.call('specs.publishing.set', { params: { orgId: team.orgId, projectId }, body: { targetId: target.id, specs, timeZone: 'UTC' } })
  return target
}
