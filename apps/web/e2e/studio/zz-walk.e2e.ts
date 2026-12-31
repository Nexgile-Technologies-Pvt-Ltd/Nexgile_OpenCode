/** SCRATCH, never pushed: the walk of epic EVA. */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { platformClient } from '../support/platform.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { ADMIN, approveAll, as, EDITOR, makeKey } from './support/releases.ts'
import { openStudio, setGaps } from './support/studio.ts'

const FLOW = `id: read-bill
title: Read a bill
case: { key: "\${input.number}" }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties:
    number: { type: string, maxLength: 40 }
    bill: { type: string, maxLength: 20000 }
  required: [number, bill]
steps:
  - { id: read, title: Read the bill, kind: agent, agent: bill-reader, with: { bill: "\${input.bill}" } }
  - { id: done, title: Done, kind: end, result: read }
output: { number: "\${steps.read.output.number}", total: "\${steps.read.output.total}" }
deadline: 1d
`
test('set up', async ({ page }) => {
  test.setTimeout(110_000)
  await signInAs(page, 'owner@acme.test')
  const org = (await platformClient(page.request).call('orgs.list', {})).items.find(({ slug }: { slug: string }) => slug === 'acme-dev')! as { id: string; slug: string }
  await openStudio(page.request, org)
  for (const group of ['qua', 'sbx'] as const) await setGaps(page.request, org, group, true)
  const client = platformClient(page.request)
  const files = [...example('bills').filter(({ path }) => !path.startsWith('tests/two')), { path: 'workflows/read-bill.yaml', content: FLOW }]
  const project = await as(EDITOR, (editor) => makeProject(editor, org, 'Bills of suppliers', files))
  await as(ADMIN, (admin) => approveAll(org, project, [admin, page.request]))
  await makeKey(page.request, org as never, 'Key of 2027')
  const { pairing, runtime } = await client.call('studio.runtimes.create', { params: { orgId: org.id }, body: { name: 'Nordstern' } })
  const paired = spawnSync('bun', ['run', 'agents:dev', 'pair', pairing.code], { cwd: '/home/user/Nexgile_OpenCode', encoding: 'utf8' })
  console.log(paired.stdout.slice(-300), paired.stderr.slice(-300))
  writeFileSync('/tmp/ck/hand.json', JSON.stringify({ org, project: project.id, runtime: runtime.id, path: projectPath(org, project) }))
  expect(paired.status).toBe(0)
})
test('sign the others in', async ({ page }) => {
  for (const who of ['owner@acme.test', 'admin@acme.test', 'editor@acme.test', 'viewer@acme.test', 'member@acme.test', 'owner@globex.test']) {
    await page.context().clearCookies()
    await signInAs(page, who)
    await page.context().storageState({ path: `/home/user/Nexgile_OpenCode/apps/web/e2e/.auth/${who}.json` })
  }
})
