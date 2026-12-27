/**
 * SRC-10 (#913): a relay in the company's own network, on the local stack. The program is the real one (`apps/relay`), started here
 * beside the browser; what it reads is the made-up Confluence Data Center of `infra/dev/fake-documents.ts`, under an address that
 * only this test knows, so that nothing but the relay can have read it.
 *
 * - Not offered while it is off for the organisation. An Admin makes the connection and a code, the program uses it, and the page says so by itself. The
 *   relay's space is chosen, counted, copied and found by a Viewer of the project; a change follows with "Check now"; the token of the
 *   wiki is on no page. The same code is refused a second time. After the connection is removed the program is turned away.
 * - A program that stopped, and a server that its file does not list: the card says which.
 * - By keyboard alone at 320 px: connect, make a code, close; the card waits for its relay; nothing is cut off.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { gotoReady } from '../support/load.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const VIEWER = 'viewer@acme.test'
const RELAY = resolve(import.meta.dirname, '../../../relay/src/main.ts')
/** The data centre's token of the made-up systems: it is in the relay's file and nowhere else. */
const TOKEN = 'made-up-confluence-data-center-token'
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)

async function order<T>(command: 'space' | 'page', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify({ product: 'datacenter', ...body }) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** The company's network: a space of this test, its wiki under an address of its own, and the relay's folder. */
class Plant {
  readonly tag = randomUUID().slice(0, 8)
  readonly key = `R${this.tag.toUpperCase()}`
  readonly folder = mkdtempSync(join(tmpdir(), 'nexgile-relay-e2e-'))
  rules = ''
  private wiki: Server | null = null
  private readonly programs = new Set<ChildProcess>()
  said = ''

  async open(over: { hosts?: string[] } = {}): Promise<void> {
    await order('space', { space: this.key, name: `Plant ${this.tag}`, pages: 3, levels: 1 })
    this.rules = (await order<{ id: string }>('page', { space: this.key, title: `Night shift ${this.tag}`, body: `<p>The zanzibar${this.tag} gate closes at ten.</p>` })).id
    const { hostname, port } = new URL(stack.fakeDocuments)
    const wiki = (this.wiki = createServer((req, res) => {
      const onward = request({ hostname, port, path: req.url, method: req.method, headers: { ...req.headers, 'x-fake-host': 'confluence.fabrikam.test' } }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(res)
      })
      onward.on('error', () => res.destroy())
      req.pipe(onward)
    }))
    await new Promise<void>((done) => wiki.listen(0, '127.0.0.1', done))
    const host = `127.0.0.1:${(wiki.address() as AddressInfo).port}`
    writeFileSync(join(this.folder, 'token'), `${TOKEN}\n`)
    writeFileSync(join(this.folder, 'relay.json'), JSON.stringify({
      server: stack.api,
      hosts: over.hosts ?? [host],
      sources: [{ ref: 'wiki', name: `Wiki ${this.tag}`, kind: 'confluence', address: `http://${host}`, space: this.key, token: { file: 'token' } }],
      state: 'state',
    }))
  }

  /** `nexgile-relay <command>` on the company's server. */
  start(...command: string[]): Promise<number | null> {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^https?_proxy$/i.test(name)))
    const program = spawn(process.env.NEXGILE_E2E_BUN ?? 'bun', [RELAY, ...command, '--config', join(this.folder, 'relay.json')], { cwd: this.folder, stdio: ['ignore', 'pipe', 'pipe'], env })
    this.programs.add(program)
    for (const out of [program.stdout, program.stderr]) out.on('data', (text: Buffer) => (this.said += text.toString()))
    return new Promise((done, fail) => {
      program.on('error', fail)
      program.on('exit', (code) => {
        this.programs.delete(program)
        done(code)
      })
    })
  }
  stop(): void {
    for (const program of this.programs) program.kill('SIGTERM')
  }
  async close(): Promise<void> {
    for (const program of this.programs) program.kill('SIGKILL')
    this.wiki?.closeAllConnections()
    this.wiki?.close()
    rmSync(this.folder, { recursive: true, force: true })
  }
}

const connections = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/connections`
const card = (page: Page) => page.locator('[data-connection]').filter({ has: page.getByRole('heading', { level: 2, name: 'Plant network', exact: true }) })
const act = (page: Page, what: string) => card(page).locator(`[data-connection-action="${what}"]`)
const pairing = (page: Page) => page.locator('dialog[data-settings-dialog="pair-relay"]')

async function flag(team: SpecsTeam, key: 'specs.knowledge_connected_sources' | 'specs.knowledge_relay') {
  await setFlag(key, '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags[key], { timeout: 30_000 }).toBe(true)
}
const show = (page: Page, team: SpecsTeam) => gotoReady(page, connections(team), () => expect(page.locator('[data-connection-action="connect"]')).toBeEnabled())

/** Makes the connection and answers the code that the page shows. */
async function connectRelay(page: Page): Promise<string> {
  await page.locator('[data-connection-action="connect"]').click()
  await page.locator('[data-choice="kind:relay"]').check()
  await page.locator('[data-connection-field="name"]').fill('Plant network')
  await page.locator('dialog[data-settings-dialog="connect"]').getByRole('button', { name: words('connect'), exact: true }).click()
  await pairing(page).locator('[data-relay-make]').click()
  await expect(pairing(page).locator('[data-relay-code="open"]')).toBeFocused()
  return (await pairing(page).locator('[data-told="code"] dd').first().innerText()).trim()
}

test('an Admin pairs a relay; a space that only it reaches is copied, found, kept current; the code works once, and a removed relay is turned away', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const plant = new Plant()
  try {
    await plant.open()
    const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: VIEWER, orgRole: 'viewer' }])
    const project = await createProject(team, { name: 'Shop', key: 'SHP' })
    await addProjectMember(team, project.id, VIEWER, 'viewer')
    const admin = team.people[ADMIN]!.page
    const viewer = team.people[VIEWER]!.page

    // not offered until it is turned on for the organisation
    await flag(team, 'specs.knowledge_connected_sources')
    await show(admin, team)
    await admin.locator('[data-connection-action="connect"]').click()
    await expect(admin.locator('[data-choice="kind:sharepoint"]')).toBeVisible()
    await expect(admin.locator('[data-choice="kind:relay"]')).toHaveCount(0)
    await flag(team, 'specs.knowledge_relay')
    await show(admin, team)

    const code = await connectRelay(admin)
    await expect(pairing(admin).locator('[data-told="command"]')).toContainText(`nexgile-relay pair ${code}`)
    await expect(pairing(admin).locator('[data-told="address"]')).toContainText(new URL(stack.web).origin)
    await expectNoSeriousViolations(admin)

    // the person at the server: the dialog says that the code was used, the card what the relay reads
    expect(await plant.start('pair', code), plant.said).toBe(0)
    await expect(pairing(admin).locator('[data-relay-code="paired"]')).toBeVisible({ timeout: 20_000 })
    await pairing(admin).locator('[data-relay-done]').click()
    const ran = plant.start('run')
    await expect(card(admin).locator('[data-place="wiki"]')).toContainText(`Wiki ${plant.tag}`, { timeout: 60_000 })
    await expect(card(admin)).toHaveAttribute('data-connection-state', 'ok')
    await expect(card(admin).locator('[data-relay-version]')).toHaveText(/^\d+\.\d+\.\d+$/)
    await expect(card(admin).locator('[data-relay-waiting="0"]')).toBeVisible()
    await expectNoSeriousViolations(admin)

    // the code worked once: a second program is refused, and the first goes on
    const thief = new Plant()
    await thief.open()
    try {
      expect(await thief.start('pair', code)).not.toBe(0)
      expect(thief.said).toContain('code')
    } finally {
      await thief.close()
    }

    // the space, from the choice to the search
    const knowledge = `${specsPaths.project(team.orgSlug, 'SHP')}/knowledge`
    await openShown(admin, team, knowledge, admin.locator('[data-knowledge-connect]'))
    await admin.locator('[data-knowledge-connect]').click()
    await expect(admin.locator('[data-choose-connection] option:checked')).toHaveText('Plant network')
    const choose = admin.locator('dialog[data-settings-dialog="choose-place"]')
    await choose.locator('[data-place]').filter({ hasText: `Wiki ${plant.tag}` }).locator('[data-place-choose]').click()
    await expect(choose.locator('[data-place-chosen]')).toHaveText(`Wiki ${plant.tag}`)
    await admin.locator('[data-choose-count]').click()
    await expect(admin.locator('[data-choose-step="counted"]')).toBeVisible({ timeout: 60_000 })
    await expect(choose.locator('[data-counted-total]')).toContainText('4 files')
    await admin.locator('[data-choice="readers:everyone"]').check()
    await admin.locator('[data-readers-sure]').check()
    await expectNoSeriousViolations(admin)
    await admin.locator('[data-choose-start]').click()
    const source = admin.locator('[data-knowledge-connected]').filter({ has: admin.getByRole('heading', { level: 3, name: `Wiki ${plant.tag}`, exact: true }) })
    await expect(source).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })
    await expect(source).toContainText('4 files')

    const find = async (text: string) => {
      await openShown(viewer, team, knowledge, viewer.locator('[data-knowledge-search]'))
      await viewer.locator('[data-knowledge-search]').fill(text)
      await viewer.locator('[data-knowledge-search-submit]').click()
    }
    await expect(async () => {
      await find(`zanzibar${plant.tag}`)
      await expect(viewer.getByText(`Night shift ${plant.tag}`).first()).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 60_000 })

    // a change at the source
    await order('page', { id: plant.rules, body: `<p>The kerguelen${plant.tag} gate closes at nine.</p>` })
    await source.locator('[data-knowledge-sync-now]').click()
    await expect(async () => {
      await find(`kerguelen${plant.tag}`)
      await expect(viewer.getByText(`Night shift ${plant.tag}`).first()).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 90_000 })

    // what the relay signs in with is on no page; taken away, the relay's next request is refused
    await show(admin, team)
    expect(await admin.content()).not.toContain(TOKEN)
    expect(plant.said).not.toContain(TOKEN)
    await act(admin, 'remove').click()
    const remove = admin.locator('dialog[data-settings-dialog="remove-connection"]')
    await remove.locator('[data-choice="copies:delete"]').check()
    await remove.locator('[data-connection-remove]').click()
    await expect(card(admin)).toHaveCount(0)
    await expect.poll(() => plant.said, { timeout: 45_000 }).toMatch(/"event":"relay\.refused","reason":"[a-z_]+"/)
    plant.stop()
    await ran
  } finally {
    await plant.close()
  }
})

test('the card says that the program does not allow a server and that it stopped; a relay that is paired again takes its place, and switched off nothing is read', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const plant = new Plant()
  const next = new Plant()
  try {
    await plant.open({ hosts: ['wiki.example.test'] })
    await next.open()
    const team = await specsTeam(browser, [])
    await flag(team, 'specs.knowledge_connected_sources')
    await flag(team, 'specs.knowledge_relay')
    await show(page, team)

    // its file names a source on a server that the same file does not allow: the relay itself reads nothing there
    expect(await plant.start('pair', await connectRelay(page)), plant.said).toBe(0)
    await expect(pairing(page).locator('[data-relay-code="paired"]')).toBeVisible({ timeout: 20_000 })
    await page.keyboard.press('Escape')
    await expect(pairing(page)).toHaveCount(0)
    const first = plant.start('run')
    await expect(card(page).locator('[data-place="wiki"]')).toHaveAttribute('data-place-access', 'none', { timeout: 60_000 })
    await expect(card(page).locator('[data-place="wiki"]')).toContainText(words('relay.problem.hostNotListed'))

    // another program takes its place: the first is turned away
    await act(page, 'code').click()
    await expect(pairing(page).locator('[data-relay-again]')).toHaveText(words('relay.pairedBefore'))
    await pairing(page).locator('[data-relay-make]').click()
    const code = (await pairing(page).locator('[data-told="code"] dd').first().innerText()).trim()
    // spaces, small letters and no dashes: as a person types it
    expect(await next.start('pair', code.replaceAll('-', ' ').toLowerCase()), next.said).toBe(0)
    await expect(pairing(page).locator('[data-relay-code="paired"]')).toBeVisible({ timeout: 20_000 })
    await pairing(page).locator('[data-relay-done]').click()
    const second = next.start('run')
    await expect(card(page).locator('[data-place="wiki"]')).toHaveAttribute('data-place-access', 'read', { timeout: 60_000 })
    await expect(card(page)).toContainText(`Wiki ${next.tag}`)
    await expect.poll(() => plant.said, { timeout: 45_000 }).toContain('"event":"relay.refused"')
    plant.stop()
    await first

    // switched off: the card stays, nothing that calls the relay can be pressed, and it can still be paused
    await setFlag('specs.knowledge_relay', '--remove-allow-org', team.orgSlug)
    await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_relay'], { timeout: 30_000 }).toBe(false)
    await show(page, team)
    await expect(page.locator('[data-relays-off]')).toHaveText(words('relay.off'))
    await expect(act(page, 'code')).toBeDisabled()
    await act(page, 'pause').click()
    await expect(card(page)).toHaveAttribute('data-connection-state', 'paused')
    await expectNoSeriousViolations(page)
    next.stop()
    await second
  } finally {
    await plant.close()
    await next.close()
  }
})

test.describe('at 320 px', () => {
  test.use({ viewport: { width: 320, height: 720 } })

  test('by keyboard alone: connect a relay, make its code, close; the card waits for it, and nothing is cut off', async ({ page, browser, specsTeam }) => {
    test.setTimeout(120_000)
    const team = await specsTeam(browser, [])
    await flag(team, 'specs.knowledge_connected_sources')
    await flag(team, 'specs.knowledge_relay')
    await show(page, team)
    const tabTo = async (target: ReturnType<Page['locator']>) => {
      for (let i = 0; i < 40; i++) {
        if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return
        await page.keyboard.press('Tab')
      }
      await expect(target).toBeFocused()
    }
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      for (const part of await page.locator('dialog[open] [data-dialog-body]').all()) expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    }
    await tabTo(page.locator('[data-connection-action="connect"]'))
    await page.keyboard.press('Enter')
    await tabTo(page.locator('[data-choice="kind:sharepoint"]'))
    // the relay is one of the choices; the arrow goes round to it
    for (let i = 0; i < 12 && !(await page.locator('[data-choice="kind:relay"]').isChecked()); i++) await page.keyboard.press('ArrowDown')
    await expect(page.locator('[data-choice="kind:relay"]')).toBeChecked()
    await expect(page.locator('[data-connection-about="relay"] li')).toHaveCount(4)
    // no address, no credential: only a name is asked for
    await expect(page.locator('dialog[open] input:not([type="radio"])')).toHaveCount(1)
    await tabTo(page.locator('[data-connection-field="name"]'))
    await page.keyboard.insertText('Plant network')
    await fits()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Enter')
    await expect(pairing(page).locator('[data-connection-guide], a[href="/guides/connect-relay"]').first()).toBeVisible()
    await tabTo(pairing(page).locator('[data-relay-make]'))
    await page.keyboard.press('Enter')
    await expect(pairing(page).locator('[data-relay-code="open"]')).toBeFocused()
    await fits()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(pairing(page)).toHaveCount(0)
    await expect(card(page)).toContainText(words('relay.waits'))
    await expect(act(page, 'code')).toBeVisible()
    await fits()
    await expectNoSeriousViolations(page)
  })
})
