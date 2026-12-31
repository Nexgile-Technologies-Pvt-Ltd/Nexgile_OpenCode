/** SCRATCH, never pushed: the walk by hand of EVA-5 with the real Runtime of agents:dev and real boxes. */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { platformClient } from '../support/platform.ts'
import { judgesPath } from './support/judges.ts'
import { example, makeProject } from './support/projects.ts'
import { openStudio, setGaps } from './support/studio.ts'

const DAY = (n: number) => `${1 + (n % 28)} March 2026`
/** 20 bills: 3 with a wrong total, 2 delivered before they were ordered, 1 without a number. */
export const bills = Array.from({ length: 20 }, (_, n) => {
  const [a, b] = [100 + 7 * n, 4.5 + n]
  const total = a + b + ([4, 9, 14].includes(n) ? 10 : 0)
  const late = [6, 12].includes(n)
  const number = n === 17 ? 'without a number' : `INV-${String(n + 1).padStart(4, '0')}`
  return {
    path: `tests/bill-${String(n + 1).padStart(2, '0')}.yaml`,
    content: `id: bill-${String(n + 1).padStart(2, '0')}\ntitle: Bill ${n + 1}${n === 3 ? ' — Übergröße für Löhne' : ''}\nagent: bill-reader\ninput:\n  bill: "${number}, ordered ${late ? '20 March 2026' : DAY(1)}, delivered ${late ? '3 March 2026' : '22 March 2026'}. Lamp ${a.toFixed(2)}, bulb ${b.toFixed(2)}. Total ${total.toFixed(2)} euros."\n`,
  }
})

test('set up', async ({ page }) => {
  test.setTimeout(110_000)
  await signInAs(page, 'owner@acme.test')
  const org = (await platformClient(page.request).call('orgs.list', {})).items.find(({ slug }: { slug: string }) => slug === 'acme-dev')! as { id: string; slug: string }
  await openStudio(page.request, org)
  for (const group of ['qua', 'sbx'] as const) await setGaps(page.request, org, group, true)
  const client = platformClient(page.request)
  const files = example('bills' as 'refund').filter(({ path }) => !path.startsWith('tests/'))
  const project = await makeProject(page.request, org, 'Read the bills', [...files, ...bills])
  const { pairing, runtime } = await client.call('studio.runtimes.create', { params: { orgId: org.id }, body: { name: 'Machine of the test' } })
  const paired = spawnSync('bun', ['run', 'agents:dev', 'pair', pairing.code], { cwd: '/home/user/Nexgile_OpenCode', encoding: 'utf8' })
  console.log(paired.stdout.slice(-300), paired.stderr.slice(-300))
  writeFileSync('/tmp/ck/hand.json', JSON.stringify({ org, project: project.id, runtime: runtime.id, path: judgesPath(org, project) }))
  expect(paired.status).toBe(0)
})

test('sign the others in', async ({ page }) => {
  for (const who of ['admin@acme.test', 'editor@acme.test', 'viewer@acme.test', 'member@acme.test', 'owner@globex.test']) {
    await page.context().clearCookies()
    await signInAs(page, who)
    await page.context().storageState({ path: `/home/user/Nexgile_OpenCode/apps/web/e2e/.auth/${who}.json` })
  }
})

test('a second project', async ({ page }) => {
  await signInAs(page, 'owner@acme.test')
  const org = (await platformClient(page.request).call('orgs.list', {})).items.find(({ slug }: { slug: string }) => slug === 'acme-dev')! as { id: string; slug: string }
  const project = await makeProject(page.request, org, 'Read the letters', example('bills' as 'refund').filter(({ path }) => !path.startsWith('judges/') && !path.startsWith('scripts/')))
  writeFileSync('/tmp/ck/hand2.json', JSON.stringify({ org, project: project.id, path: judgesPath(org, project) }))
})
