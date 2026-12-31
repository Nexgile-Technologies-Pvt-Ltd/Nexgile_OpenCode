/**
 * The list of findings of Cowork (SCN-1) on the local stack: its switch is off by default, so a test opens it for its own organisation. The repositories
 * are of the made-up Bitbucket (`infra/dev/fake-bitbucket.ts`), and what is found comes in as the file of a made-up scanner.
 */
import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext } from '@playwright/test'
import type { TakenCodeFindingFile } from '@nexgile/platform-client'
import { setFlag } from './admin.ts'
import { platformClient } from './platform.ts'
import { stack } from './stack.ts'

export interface FindingsOrg {
  id: string
  slug: string
}
export const SCANNER = 'Made-up Scanner'

export async function setFindings(request: APIRequestContext, org: FindingsOrg, on: boolean): Promise<void> {
  await setFlag('cloud.findings', on ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags['cloud.findings'], { timeout: 30_000 }).toBe(on)
}

/** Repositories of a workspace of their own, connected to the organisation; the answer has their ids in the order of the names. */
export async function connectRepositories(request: APIRequestContext, org: FindingsOrg, names: readonly string[]): Promise<{ workspace: string; ids: string[] }> {
  const [workspace, token] = [`shop-${randomUUID().slice(0, 8)}`, `made-up-${randomUUID()}`]
  const order = async (command: string, body: object) => {
    const answer = await fetch(`${stack.fakeBitbucket}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
    if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  }
  for (const name of names) await order('repository', { workspace, name, project: 'SHOP' })
  await order('token', { token, target: workspace })
  const client = platformClient(request)
  await client.call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'bitbucket', baseUrl: `https://bitbucket.org/${workspace}`, label: workspace, token, expiresAt: null } }, { idempotencyKey: randomUUID() })
  const items: Array<{ id: string; fullName: string }> = []
  for (let cursor: string | undefined, isFirst = true; isFirst || cursor; isFirst = false) {
    const page = await client.call('repositories.list', { params: { orgId: org.id }, query: { limit: 100, ...(cursor && { cursor }) } })
    items.push(...page.items)
    cursor = page.nextCursor ?? undefined
  }
  return { workspace, ids: names.map((name) => items.find(({ fullName }) => fullName === `${workspace}/${name}`)!.id) }
}

export interface MadeUp {
  rule: string
  title: string
  /** As SARIF has it, `security-severity`. */
  severity?: number
  cwe?: number
  path?: string
  line?: number
  code?: string
  why?: string
}
/** The file of a scanner, SARIF 2.1.0. */
export const sarifOf = (found: readonly MadeUp[], scanner = SCANNER) => ({
  version: '2.1.0',
  runs: [{
    tool: {
      driver: {
        name: scanner,
        rules: [...new Map(found.map((one) => [one.rule, one])).values()].map(({ rule, title, severity = 7.5, cwe, why }) => ({
          id: rule, shortDescription: { text: title }, ...(why && { fullDescription: { text: why } }), properties: { 'security-severity': String(severity), tags: ['security', ...(cwe ? [`external/cwe/cwe-${cwe}`] : [])] },
        })),
      },
    },
    results: found.map(({ rule, title, path = 'src/orders.ts', line = 41, code }) => ({
      ruleId: rule, message: { text: title }, level: 'error',
      locations: [{ physicalLocation: { artifactLocation: { uri: path }, region: { startLine: line, ...(code && { snippet: { text: code } }) }, ...(code && { contextRegion: { startLine: Math.max(1, line - 1), snippet: { text: `// the line before\n${code}\n// the line after` } } }) } }],
    })),
  }],
})

export const SQL: MadeUp = { rule: 'sql-injection', title: 'SQL is put together from the address', severity: 8.8, cwe: 89, path: 'src/orders.ts', line: 41, code: "db.query('select * from orders where id = ' + req.query.id)", why: 'What stands in the address becomes a part of the query, so a caller can read every order.' }
export const COOKIE: MadeUp = { rule: 'cookie-readable', title: 'The cookie can be read by a script', severity: 5, cwe: 1004, path: 'src/session.ts', line: 12, code: "res.cookie('session', id)" }
export const LENGTH: MadeUp = { rule: 'no-length', title: 'The name has no longest length', severity: 2, cwe: 770, path: 'src/people.ts', line: 7 }

export async function takeIn(request: APIRequestContext, org: FindingsOrg, repositoryId: string, file: object, { whole = false, branch }: { whole?: boolean; branch?: string } = {}): Promise<TakenCodeFindingFile> {
  const bytes = new TextEncoder().encode(JSON.stringify(file))
  return platformClient(request).call('security.file.take', { params: { orgId: org.id }, query: { repositoryId, whole: whole ? 'true' : 'false', ...(branch && { branch }) } }, { rawBody: { contentType: 'application/sarif+json', bytes } })
}

/** Many findings of one repository: `src/part-3/file-17.ts`. */
export const many = (count: number): MadeUp[] =>
  Array.from({ length: count }, (_, n) => ({ rule: `rule-${n % 20}`, title: `Made-up weakness ${String(n + 1).padStart(5, '0')}`, severity: [9.5, 8, 5, 2][n % 4]!, cwe: 79, path: `src/part-${n % 37}/file-${n}.ts`, line: (n % 400) + 1 }))
