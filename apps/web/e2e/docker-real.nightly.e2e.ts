/**
 * MCH-5's normal way with a real model (`realModel`: `NEXGILE_E2E_MODEL_PROVIDER`, `NEXGILE_E2E_MODEL_API_KEY`; skipped without the key):
 * a thread is told that a project's test fails. The test starts a PostgreSQL in a container, so the thread has to run Docker itself: once to see
 * why it fails, and again when the code is repaired. Then the test of this file asks the repaired function about other values and an empty
 * database, in a container of its own. `docker.e2e.ts` has the settings and the card, step by step.
 *
 * It prints the calls, the tokens and the seconds. In runner containers only (`NEXGILE_DEV_RUNNERS=provider`), with a way to Docker Hub.
 */
import { setFlag } from './support/admin.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { inTerminal, readyWorkspace, shot } from './support/screen.ts'
import { en } from './support/session-checks.ts'
import { asOwner, deleteWorkspaces } from './support/workspace.ts'

/** "Docker Hub" under Settings, Network access (`CONTAINER_PRESETS` in `src/settings/pages/network-model.ts`). */
const DOCKER_HUB = ['registry-1.docker.io', 'auth.docker.io', 'production.cloudfront.docker.com', 'production.cloudflare.docker.com', 'docker-images-prod.6aa30f8b08e16409b46e0173d6de2f56.r2.cloudflarestorage.com']

const COMPOSE = `services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_PASSWORD: test
    healthcheck:
      test: [CMD, pg_isready, -U, postgres, -h, 127.0.0.1]
      interval: 1s
      retries: 60
`
const ORDERS = `create table order_lines (order_id bigint not null, article text not null, price numeric(10, 2) not null, quantity integer not null default 1);

-- What a customer pays for an order
create function order_total(wanted bigint) returns numeric language sql stable as $$
  select sum(price) from order_lines where order_id = wanted
$$;
`
const TEST = `// Starts a PostgreSQL in a container (compose.yaml) and asks it: node --test orders.test.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'

const compose = (args, input) => execFileSync('docker', ['compose', ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] })
const sql = (text) => compose(['exec', '-T', 'db', 'psql', '-U', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'], text).trim()

before(() => {
  compose(['up', '-d', '--wait'])
  sql(readFileSync(new URL('orders.sql', import.meta.url), 'utf8'))
})
after(() => compose(['down', '-v']))

test('an order costs the sum of its lines', () => {
  sql("insert into order_lines values (1, 'Lamp', 20, 1), (1, 'Bulb', 2.50, 4)")
  assert.equal(sql('select order_total(1)'), '30.00')
})
`
/** Other values, and an order that has no lines: nothing that the project's own test says. */
const OTHER = `set -e
docker compose -p other up -d --wait 2>/dev/null
ask() { docker compose -p other exec -T db psql -U postgres -qAt -v ON_ERROR_STOP=1 "$@"; }
ask < orders.sql
echo "nothing $(ask -c 'select coalesce(order_total(7), 0) = 0')"
ask -c "insert into order_lines values (7, 'Chair', 49.99, 3), (7, 'Table', 120, 1), (8, 'Lamp', 5, 9)"
echo "total $(ask -c 'select order_total(7)::numeric(10, 2)')"
docker compose -p other down -v 2>/dev/null
echo over
`
const TASK = 'The test of this project fails: node --test orders.test.mjs. It starts a PostgreSQL in a container. Run it, find out why it fails, repair the code and not the test, run it again, and tell me in two sentences what was wrong.'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.use({ actionTimeout: 20_000 })
test.beforeEach(async ({ org }) => {
  await setFlag('cloud.containers', '--enabled', 'true', '--allow-org', org.slug)
  await asOwner(org, client => client.call('orgs.egress.set', { params: { orgId: org.id }, body: { allowedHosts: DOCKER_HUB } }))
})
test.afterEach(async ({ org }) => {
  await setFlag('cloud.containers', '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

test('a real model repairs what a test with a database container found, and runs it before and after @nightly', async ({ page, org, fakeGithub, realModel }) => {
  test.setTimeout(15 * 60_000)
  const files = { 'compose.yaml': COMPOSE, 'orders.sql': ORDERS, 'orders.test.mjs': TEST, 'package.json': '{ "name": "orders", "private": true, "type": "module" }\n' }
  const { folder } = await readyWorkspace(page, org, { fakeGithub, model: realModel }, 'medium', files)
  const read = (name: string) => page.evaluate(path => (window as unknown as { electronAPI: { readFile(path: string): Promise<string> } }).electronAPI.readFile(path).catch(() => ''), `${folder}/${name}`)
  const from = Date.now()
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(TASK)
  await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()

  const allow = page.locator('[data-tutorial="permission-allow-button"]').locator('visible=true').first()
  const calls = realModel.proxy.responses
  let asked = 0
  await expect(async () => {
    if (await allow.count() > 0) {
      asked++
      await allow.click()
    }
    expect(await read('orders.sql'), 'the function is repaired').not.toBe(ORDERS)
    expect(calls.at(-1), 'the agent has said its last word').toMatchObject({ toolCalls: 0 })
  }).toPass({ timeout: 12 * 60_000, intervals: [500] })
  const sum = (of: 'input' | 'cached' | 'output') => calls.reduce((all, call) => all + (call.usage?.[of] ?? 0), 0)
  console.log(`[mch-5] ${realModel.upstreamModel}: ${calls.length} calls, ${sum('input')} tokens read (${sum('cached')} of them from the cache), ${sum('output')} written, ${Math.round((Date.now() - from) / 1000)} s, ${asked} questions to the person`)
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible({ timeout: 60_000 })
  await shot(page, 'docker-real-model')

  expect(calls.map(call => call.status).filter(status => status !== 200)).toEqual([])
  expect(await read('orders.test.mjs'), 'the test stays as it was').toBe(TEST)
  // The agent may have left a database of its own running
  await inTerminal(page, `docker compose down -v; (node --test orders.test.mjs; echo "code $?") > test.txt 2>&1; bash -c "$(echo ${Buffer.from(OTHER).toString('base64')} | base64 -d)" > other.txt 2>&1`)
  await expect.poll(() => read('other.txt'), { timeout: 180_000 }).toContain('over')
  expect(await read('test.txt')).toMatch(/pass 1[\s\S]*code 0/)
  expect(await read('other.txt')).toBe('nothing t\ntotal 269.97\nover\n')
})
