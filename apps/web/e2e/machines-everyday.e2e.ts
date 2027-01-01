/**
 * The walk of the epic "The machine" (#2297) over its pages of the settings, on the local stack and without a container: everything of the epic is on, the
 * organisation is a German one, and its owner has a phone of 390 px and the keyboard. Each page is filled as on a bad day (a build that failed, a machine
 * that is away, a system whose address changed), so that the sentences for it stand there, and each window of it is opened, read and closed.
 *
 * What each page does is in the tests of its own: `environments*`, `machines*`, `pools`, `network-systems`, `cloud-sign-in`, `phone-panel`; who may see them,
 * and that nothing of them is there while the switches are off, in `machine-pages`.
 */
import type { Locator, Page } from '@playwright/test'
import { A, B, build, details, environment, step } from '../src/settings/__tests__/environments-fixtures'
import { GPU, id, key, machine, pool, withCards } from '../src/settings/__tests__/machines-fixtures'
import { setFlag } from './support/admin.ts'
import { answerWith as environmentsAre, reading } from './support/environments-page.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { keyboardOf } from './support/hands.ts'
import { setLanguages } from './support/languages.ts'
import { looksRight } from './support/looks-right.ts'
import { ago, answerWith as machinesAre } from './support/machines-page.ts'
import { localStack } from './support/notifications.ts'
import { platformClient } from './support/platform.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switches')

const SWITCHES = [
  'cloud.environments', 'cloud.containers', 'cloud.side_services', 'cloud.desktop_screen', 'cloud.phone_emulator', 'cloud.own_machines', 'cloud.private_network',
  'cloud.identity_tokens', 'cloud.thread_machines', 'specs.knowledge_relay',
]
const PHONE = { width: 390, height: 844 }

const allOn = async (org: TestOrg, isOn: boolean) => { for (const flag of SWITCHES) await setFlag(flag, ...(isOn ? ['--enabled', 'true', '--allow-org'] : ['--remove-allow-org']), org.slug) }

test.use({ viewport: PHONE, hasTouch: true })
test.afterEach(({ page, org }) => setLanguages(page.request, org, false))

/** A system of the company's network, as the platform tells it. */
const system = (n: number, name: string, over: Record<string, unknown> = {}, access: Record<string, unknown> = {}) => ({
  id: id(n), relayId: id(300), kind: 'https', name, address: `https://${name.toLowerCase()}.acme.internal`, hosts: [`${name.toLowerCase()}.acme.internal`], port: 443, readsOnly: false,
  limited: false, signsIn: true, problem: null, databases: [], used: { connections: 0, requests: 0, bytes: 0 }, version: 1, ...over,
  access: { openFor: 'nobody', workspaces: [], repositories: [], ruleSets: [], changed: false, by: null, at: null, ...access },
})

/** The systems of the network, put in: closed, open for all, its address changed, and one that does not answer. */
async function systemsAre(page: Page, org: TestOrg): Promise<void> {
  const root = `/api/v1/orgs/${org.id}/network/systems`
  const items = [
    system(301, 'Pakete', { used: { connections: 0, requests: 1_204, bytes: 0 } }, { openFor: 'all', by: { id: id(90), name: 'Olivia Owner' }, at: ago(300) }),
    system(302, 'Orders', { readsOnly: true }),
    system(303, 'Ledger', { limited: true, problem: 'unreachable' }, { openFor: 'some', changed: true }),
  ]
  const use = { hour: ago(120), firstAt: ago(119), lastAt: ago(100), workspace: { id: id(71), name: 'shop-demo' }, database: null, person: { id: id(91), name: 'Eddie Editor' }, connections: 0, requests: 1_204, refused: 0, bytesUp: 48_000, bytesDown: 9_400_000 }
  const uses = [use, { ...use, hour: ago(300), firstAt: ago(299), lastAt: ago(299), person: null, requests: 2, refused: 2, bytesUp: 0, bytesDown: 0 }]
  await page.route(url => url.pathname.startsWith(root), route => route.fulfill({
    json: new URL(route.request().url()).pathname === root
      ? { relays: [{ id: id(300), name: 'berlin-1', state: 'connected', lastSeenAt: ago(0), systems: 3 }, { id: id(310), name: 'paris-1', state: 'away', lastSeenAt: ago(90), systems: 0 }], items, nextCursor: null, total: items.length }
      : { items: uses, nextCursor: null },
  }))
}

test('the pages of the machine in German, on a phone and by keyboard alone, filled as on a bad day: every window is read and gives the focus back', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.setTimeout(600_000)
  consoleGuard.allow(/Failed to load resource|net::ERR_/)
  const settings = (name: string) => `/o/${org.slug}/settings/${name}`
  const hand = keyboardOf(page)
  /** Opens a window with the keyboard, reads it, and leaves it with Escape: the focus is back where it was. */
  const through = async (opener: Locator, what: string, inside?: (dialog: Locator) => Promise<void>) => {
    await test.step(what, async () => {
      await hand.press(opener)
      const dialog = page.locator('dialog[open]').last()
      await expect(dialog).toBeVisible()
      await looksRight(page, what)
      await inside?.(dialog)
      await page.keyboard.press('Escape')
      await expect(page.locator('dialog[open]')).toHaveCount(0)
      await expect.soft(opener, `${what}: the focus is back`).toBeFocused()
    })
  }
  const shown = async (name: string, ready: Locator, what = name) => {
    await page.goto(settings(name))
    await expect(ready).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    await looksRight(page, what)
  }
  try {
    await allOn(org, true)
    await setLanguages(page.request, org, true)
    const client = platformClient(page.request), params = { orgId: org.id }
    await client.call('orgs.language.set', { params, body: { language: 'de' } })
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo', 'hello-world'] })

    // Environments: one that is used and one whose last build failed, with its log and its versions
    const used = build({ number: 8 }), failed = build({ number: 9, state: 'failed', usable: false, failure: 'step_failed', bytes: null, progress: { step: 1, of: 2 } })
    const broken = details({ reading, failedStep: 0, message: 'npm ci ended with exit code 1.', steps: [step({ state: 'failed', exitCode: 1 })] })
    await environmentsAre(page, org, {
      items: [environment({ id: A }), environment({ id: B, repositories: [{ id: B, fullName: 'acme/payment-service', removed: false }], used, latest: failed })],
      versions: [failed, used, build({ number: 7, cause: 'nightly', causePath: null })],
      build: (_id, number) => (number === 9 ? broken : details({ reading })), log: ['npm error code ERESOLVE'],
    })
    const environments = page.locator('[data-settings-table="environments"]')
    await shown('environments', environments)
    await through(page.locator('[data-environment-add]').first(), 'environment-add')
    await hand.press(environments.getByRole('button').filter({ hasText: 'payment-service' }))
    await expect(page.locator('[data-build-failure="step_failed"]')).toBeVisible()
    await looksRight(page, 'environment-failed')
    await through(page.locator('[data-environment-change]'), 'environment-change')
    await through(page.locator('[data-environment-delete]'), 'environment-delete')
    // Two good versions stand against each other, beside the one that is looked at
    await hand.press(page.locator('[data-version="8"]').getByRole('button').first())
    await through(page.locator('[data-environment-compare]'), 'environment-compare')

    // Machines of the organisation: away, paused, too old, full, one with a graphics card, and a pool that waits
    await machinesAre(page, org, {
      items: [
        machine({ lastSeenAt: ago(0), poolId: id(70) }), withCards([GPU], { id: id(2), name: 'gpu-lab', workspaces: 1, lastSeenAt: ago(0) }),
        machine({ id: id(3), name: 'old-rack', state: 'away', awaySince: ago(12), lastSeenAt: ago(12), workspaces: 2, running: 0 }),
        machine({ id: id(4), name: 'small', state: 'paused', pausedAt: ago(60), workspaces: 0, running: 0 }),
        machine({ id: id(5), name: 'museum', state: 'outdated', version: '0.9.0', update: { state: 'off', version: null, at: null, problem: null } }),
        machine({ id: id(6), name: 'crowded', notice: { kind: 'full', at: ago(1) } }),
      ],
      pools: [pool({ id: id(70), name: 'Rechenzentrum' })], keys: [key()],
      workspaces: [{ id: id(71), name: 'shop-demo', state: 'running', owner: { userId: id(90), displayName: 'Olivia Owner' } }], people: [{ userId: id(91), displayName: 'Eddie Editor' }],
    }, route => route.fulfill({ status: 201, json: { key: 'NXM-7K2M-94QD-BX3T-0WHP', info: key({ createdAt: ago(0), expiresAt: ago(-60) }) } })) // gitleaks:allow: a test value, not a secret (OPS-05)
    await shown('machines', page.locator('[data-settings-table="machines"]'))
    await through(page.locator('[data-pool-new]'), 'pool-new')
    await through(page.locator('[data-pool-open]').first(), 'pool-change')
    await through(page.locator('[data-machine-key-withdraw]').first(), 'machine-key-withdraw')
    await hand.press(page.locator(`[data-machine-open="${id(3)}"]`))
    await expect(page.locator('[data-machine-workspaces]')).toBeVisible()
    await looksRight(page, 'machine-away')
    await through(page.locator('[data-machine-rename]'), 'machine-rename')
    await through(page.locator('[data-machine-remove]'), 'machine-remove')
    await hand.press(page.locator('[data-machine-pair]').first())
    await expect(page.locator('[data-pair-commands]')).toBeVisible()
    await looksRight(page, 'machine-pair')

    // Docker, phones and databases are switches of the page Workspaces
    await shown('workspaces', page.locator('#settings-workspaces-containers'))
    await expect(page.locator('#settings-workspaces-phones')).toBeVisible()

    await systemsAre(page, org)
    const systems = page.locator('[data-settings-table="systems"]')
    await shown('network', systems)
    await through(systems.locator('[data-system-change]').nth(1), 'system-open')
    await through(systems.locator('[data-system-uses]').filter({ visible: true }).first(), 'system-uses')

    await shown('cloud-sign-in', page.locator('[data-steps]'))
    await through(page.locator('[data-steps-add]'), 'cloud-sign-in-add')
    await client.call('cloudSignIns.create', { params, body: { name: 'amazon', settings: { cloud: 'aws', role: 'arn:aws:iam::123456789012:role/nexgile-readonly', region: 'eu-central-1' }, repositoryIds: [repositories[0]!.id] } })
    await shown('cloud-sign-in', page.locator('[data-settings-table="cloud-sign-ins"]'), 'cloud-sign-in-made')
    await through(page.locator('[data-steps-change]'), 'cloud-sign-in-change')
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await allOn(org, false)
  }
})
