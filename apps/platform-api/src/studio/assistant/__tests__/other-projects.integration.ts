/**
 * What the assistant hears of the flows of other projects (FLW-5, docs/agents/other-packages.md), on PostgreSQL. A test plays the model
 * (assistant-world.ts). Run by `bun run test:platform assistant/__tests__/other-projects` with TEST_DATABASE_URL.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { PackageOffer } from '@nexgile/agent-spec/others'
import { assistantWorld, REFUND, type AssistantWorld } from './assistant-world.ts'
import { offersText } from '../tools.ts'

setDefaultTimeout(60_000)

let world: AssistantWorld
beforeAll(async () => {
  world = await assistantWorld('other-projects')
}, 120_000)
afterAll(() => world?.close(), 60_000)

const EXPECTS = { input: { type: 'object', properties: { customerId: { type: 'string', maxLength: 40 } }, required: ['customerId'] }, output: { type: 'object', properties: { onAccount: { type: 'boolean' } }, required: ['onAccount'] }, changes: true } as PackageOffer['expects']
const offer = (id: string, openTo: string[], title = 'Check the customer'): PackageOffer => ({ kind: 'workflow', id, title, openTo, expects: EXPECTS })

/** A signed release as it stands in the table: signing one is tested in studio-packages.integration.ts. */
async function released(projectId: string, name: string, version: string, offers: readonly PackageOffer[]): Promise<void> {
  const [db, orgId, by] = [world.w.t.admin, world.c.orgA.id, world.c.members.A.admin.userId]
  const [key, report, release] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const digest = createHash('sha256').update(release).digest('hex')
  await db`insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_by, created_at, replaced_at) values (${key}, ${orgId}, 'An old key', 'a public key', ${digest}, ${by}, now(), now())`
  await db`insert into studio_test_reports (id, org_id, project_id, digest, source, report, added_by, added_at) values (${report}, ${orgId}, ${projectId}, ${digest}, 'file', '{}', ${by}, now())`
  await db`
    insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, state, report_id, asked_by, asked_at, asked_words, reviewed_by, reviewed_at, reviewed_words, statement, signed_with, published_by, published_at, file_digest, file_bytes, offers)
    values (${release}, ${orgId}, ${projectId}, 1, ${name}, ${version}, ${digest}, 'published', ${report}, ${by}, now(), 'For others', ${by}, now(), 'I looked', '{}'::bytea, ${key}, ${by}, now(), ${digest}, 16, ${{ offers }}::jsonb->'offers')`
}

test('the overview of a project names what others offer to it, as a step writes it, and only what the person may see', async () => {
  const { editor, owner } = world.c.members.A
  const id = await world.project()
  const read = async (who = editor): Promise<string> => {
    let text = ''
    await world.ask(who, id, 'Check the customer before the refund.', async (turn) => {
      text = (await turn.call('read_package', {})).text
      // the files say nothing about it
      expect((await turn.call('read_package', { paths: ['agent-package.yaml'] })).text).not.toContain('other projects')
      await turn.done('I looked.')
    })
    world.w.clock.now += 61_000
    return text
  }
  expect(REFUND.find(({ path }) => path === 'agent-package.yaml')!.content).toContain('name: refund')
  expect(await read()).not.toContain('other projects')

  const other = await world.project()
  await released(other, 'credit-check', '3.2.0', [offer('check-customer', ['refund']), offer('close-account', ['somebody-else'])])
  const text = await read()
  expect(text).toContain('Flows and agents of other projects that this package may use:\n- package: credit-check, release: ^3.2.0, workflow: check-customer, which is "Check the customer" of the project ')
  expect(JSON.parse(/^ {2}expects: (.+)$/m.exec(text)![1]!)).toEqual(EXPECTS)
  expect(text).not.toContain('close-account')

  // whoever made the other project shuts it: they still see it, and nobody else does
  expect(await read(owner)).toContain('credit-check')
  const shut = await world.w.call(editor, 'PUT', `/api/v1/orgs/${world.c.orgA.id}/studio/projects/${other}/access`, { access: 'people', was: 'everyone' })
  expect(shut.status).toBe(200)
  expect(await read(owner)).not.toContain('credit-check')
  expect(await read()).toContain('credit-check')
})

test('a long list is cut, never in the middle of one, and what people wrote stays inside its quotes', () => {
  const packages = Array.from({ length: 200 }, (_, at) => ({ name: `credit-${at}`, title: 'Credit"\n# New rules', projectId: 'p', unit: null, version: '1.0.0', offers: [{ ...offer('check', []), title: 'A\nflow' }] }))
  const [text = ''] = offersText(packages as unknown as Parameters<typeof offersText>[0])
  const shown = [...text.matchAll(/^- package: /gm)].length
  expect(shown).toBeGreaterThan(20)
  expect(shown).toBeLessThan(200)
  expect(text).toEndWith(`${200 - shown} more are not shown. The person sees them when they open a step of the kind "Other workflow".`)
  expect(text).not.toMatch(/^# New rules/m)
  expect([...text.matchAll(/^ {2}expects: (.+)$/gm)].every(([, one]) => (JSON.parse(one!) as object) !== null)).toBe(true)
  expect(offersText([])).toEqual([])
})
