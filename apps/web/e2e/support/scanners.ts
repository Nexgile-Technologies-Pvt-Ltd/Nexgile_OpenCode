/**
 * The scanners of other companies (SCN-3) on the local stack: a SonarQube and a Snyk of `infra/dev/fake-scanners.ts`. Each test has projects and a key of its
 * own there, so tests beside each other see nothing of one another.
 */
import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext } from '@playwright/test'
import type { FindingSource } from '@nexgile/platform-client'
import type { FindingsOrg } from './code-findings.ts'
import { platformClient } from './platform.ts'
import { stack } from './stack.ts'

export const SONAR = 'https://sonar.fabrikam.test'

export async function order<T = { entries: string[] }>(command: 'scanner' | 'scannerentry' | 'scannerkey' | 'fail', body: object): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}
/** How an entry stands at its scanner now. */
export const there = (id: string, set?: object) => order<{ status?: string; resolution?: string | null; ignore?: { type?: string; reason?: string } | null }>('scannerentry', { id, ...(set ? { set } : {}) })

export interface MadeUpSonar {
  /** Of the project there: a part of the address of each question about it. */
  key: string
  token: string
  entries: string[]
  hotspots: string[]
}
/** A project of the made-up SonarQube for a repository, and a key that sees no other. */
export async function sonarFor(repository: string, entries: readonly object[], hotspots: readonly object[] = []): Promise<MadeUpSonar> {
  const [key, token] = [`p_${randomUUID().slice(0, 12)}`, `made-up-${randomUUID()}`]
  const made = await order<{ entries: string[]; hotspots: string[] }>('scanner', { of: 'sonarqube', repository, key, entries, hotspots })
  await order('scannerkey', { of: 'sonarqube', key: token, projects: [key] })
  return { key, token, ...made }
}

/** An organisation of the made-up Snyk with a project for each repository. */
export async function snykFor(projects: ReadonlyArray<{ repository: string; file?: string; entries: readonly object[] }>): Promise<{ organization: string; token: string; entries: string[][]; ids: string[] }> {
  const [organization, token] = [randomUUID(), `made-up-${randomUUID()}`]
  await order('scannerkey', { of: 'snyk', key: token, organizations: [organization] })
  const made: Array<{ id: string; entries: string[] }> = []
  for (const one of projects) made.push(await order('scanner', { of: 'snyk', organization, ...one }))
  return { organization, token, entries: made.map(({ entries }) => entries), ids: made.map(({ id }) => id) }
}

export const LODASH = { key: 'SNYK-JS-LODASH-1040724', title: 'Command Injection', severity: 'high', cwe: [77], problems: ['CVE-2021-23337'], dependency: { name: 'lodash', version: '4.17.15', fixedIn: '4.17.21' } }
export const MINIMIST = { key: 'SNYK-JS-MINIMIST-559764', title: 'Prototype Pollution', severity: 'medium', cwe: [1321], problems: ['CVE-2020-7598'], dependency: { name: 'minimist', version: '1.2.0', fixedIn: '1.2.2' } }
export const NO_FIX = { key: 'SNYK-JS-REQUEST-3361831', title: 'Server-side Request Forgery', severity: 'medium', cwe: [918], problems: ['CVE-2023-28155'], dependency: { name: 'request', version: '2.88.2', fixedIn: null } }
export const XSS = { rule: 'typescript:S5131', message: 'Change this code to not reflect user-controlled data.', file: 'src/search.ts', line: 31, severity: 'CRITICAL' }
export const HOTSPOT = { rule: 'typescript:S2077', category: 'sql-injection', message: 'Make sure using a dynamically formatted SQL query is safe here.', file: 'src/orders.ts', line: 52, probability: 'HIGH' }

const sources = async (request: APIRequestContext, org: FindingsOrg): Promise<FindingSource[]> => (await platformClient(request).call('security.sources.list', { params: { orgId: org.id } })).items
/** Waits until the reading that somebody asked for is over. */
export async function untilRead(request: APIRequestContext, org: FindingsOrg, sourceId: string, since = 0): Promise<FindingSource> {
  let last: FindingSource | undefined
  await expect.poll(async () => {
    last = (await sources(request, org)).find(({ id }) => id === sourceId)
    return last !== undefined && !last.isReading && last.lastReadAt !== null && Date.parse(last.lastReadAt) >= since
  }, { timeout: 60_000 }).toBe(true)
  return last!
}

export async function connectSonar(request: APIRequestContext, org: FindingsOrg, { token }: Pick<MadeUpSonar, 'token'>, writesBack = false): Promise<FindingSource> {
  const { id } = await platformClient(request).call('security.sources.add', { params: { orgId: org.id }, body: { kind: 'sonarqube', address: SONAR, key: token, writesBack } })
  return untilRead(request, org, id)
}
export async function connectSnyk(request: APIRequestContext, org: FindingsOrg, { organization, token }: { organization: string; token: string }, writesBack = false): Promise<FindingSource> {
  const { id } = await platformClient(request).call('security.sources.add', { params: { orgId: org.id }, body: { kind: 'snyk', account: organization, key: token, writesBack } })
  return untilRead(request, org, id)
}
export async function readAgain(request: APIRequestContext, org: FindingsOrg, sourceId: string): Promise<FindingSource> {
  const since = Date.parse((await sources(request, org)).find(({ id }) => id === sourceId)?.lastReadAt ?? '1970-01-01T00:00:00Z') + 1
  await platformClient(request).call('security.sources.read', { params: { orgId: org.id, sourceId } })
  return untilRead(request, org, sourceId, since)
}
