/**
 * DOR-2 (#2307, docs/cloud/api-threads.md): a script gives Cowork a task with an API token.
 *
 * 1. **Settings, API tokens**: with `cloud.start_outside` off nothing of it is on the page, and a start is refused; with it on an admin allows a
 *    host, sees its secret once, makes a new one and takes the host away again. An editor gets the page and the routes refused.
 * 2. In a real workspace container (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise): the program of the guide, copied word for word, starts a
 *    thread in a workspace that sleeps, answers its question and prints the report and the pull request. A service token does the same for a
 *    receiver that answers 500 first: it hears each change once, signed, and the page shows what it answered. The workspace sleeps again, and
 *    reading does not wake it.
 */
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { ApiTokenScope, CoworkThread, CoworkThreadCallBody } from '@nexgile/platform-client'
import type { Page } from '@playwright/test'
import { offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { bash, note, plays, report, turnDoors } from './support/door.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { REPO_ROOT, signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { landingPush, threadBranchIn } from './support/scripted.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const THREADS: ApiTokenScope[] = ['threads:read', 'threads:write']
const LONG = 120_000
const tokensPage = (org: TestOrg) => `/o/${org.slug}/settings/api-tokens`
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.apiTokens.${key}`, values)
const card = (page: Page) => page.getByRole('region', { name: words('hosts.title') })
const hostPart = (page: Page, host: string) => page.locator(`[data-callback-host="${host}"]`)

/** A personal token of `email`: making one needs a sign-in within the last 15 minutes. */
async function personalToken(org: TestOrg, email: string, name: string, scopes: ApiTokenScope[] = THREADS): Promise<string> {
  const { request } = await signedInRequestContext(email)
  try {
    return (await platformClient(request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name, scopes, expiresInDays: 1 } })).token
  } finally {
    await request.dispose()
  }
}

/** What a script sends: the API at the app's address, with the token and nothing of a browser. */
async function ask<T = CoworkThread>(org: TestOrg, token: string, method: string, path: string, body?: object, key?: string): Promise<{ status: number; body: T & { error?: { code: string; message: string; details?: unknown } } }> {
  const answer = await fetch(`${stack.web}/api/v1/orgs/${org.id}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return { status: answer.status, body: await answer.json() }
}

async function openTokens(page: Page, org: TestOrg): Promise<void> {
  await page.goto(tokensPage(org))
  await expect(page.getByRole('heading', { level: 1, name: words('title') })).toBeVisible()
}

/** Allows a host on the page and closes the dialog with its secret, which is given back. */
async function allowHost(page: Page, host: string): Promise<string> {
  await card(page).getByLabel(words('hosts.field'), { exact: true }).fill(host)
  await page.locator('[data-callback-add]').click()
  return secretShown(page)
}
async function secretShown(page: Page): Promise<string> {
  const secret = await dialog(page, 'token-reveal').locator('[data-token-reveal-value]').inputValue()
  expect(secret).toMatch(/^whsec_[A-Za-z0-9+/=]{44}$/)
  await dialog(page, 'token-reveal').getByRole('button', { name: en('web.apiTokens.reveal.close'), exact: true }).click()
  await dialog(page, 'token-reveal-confirm').getByRole('button', { name: en('web.apiTokens.reveal.done'), exact: true }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  return secret
}

test('the page: nothing of it while it is off; then a host is allowed, its secret is shown once and made anew, and it goes again', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  // the refusals that this test asks for on purpose
  consoleGuard.allow(/\/callback-hosts$/)
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'editor@acme.test', 'editor')
  const editor = await personalToken(org, 'editor@acme.test', 'early')
  await signInAs(page, 'admin@acme.test', tokensPage(org), { fresh: true })
  await expect(page.getByRole('heading', { level: 1, name: words('title') })).toBeVisible()

  // off: the page is as it was, and a start is refused
  await expect(page.locator('[data-org-tokens-create]')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  await page.locator('[data-org-tokens-create]').click()
  await expect(dialog(page, 'create-token').locator('[data-create-token-scope="workspaces:write"]')).toBeVisible()
  await expect(dialog(page, 'create-token').locator('[data-create-token-scope^="threads:"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(await ask(org, editor, 'POST', '/threads', { repository: 'acme/shop', task: 'Repair it.' })).toMatchObject({ status: 403, body: { error: { code: 'feature_disabled' } } })

  await turnDoors(org, true)
  await openTokens(page, org)
  await expect(card(page)).toContainText(words('hosts.none'))
  await expect(card(page).locator('[data-callback-guide]')).toHaveAttribute('href', /\/guides\/api-threads$/)
  await expectNoSeriousViolations(page)

  // what cannot be called is said under the field, and nothing is kept
  for (const host of ['', 'ftp://ci.acme.test', '10.0.0.7', 'build.internal']) {
    await card(page).getByLabel(words('hosts.field'), { exact: true }).fill(host)
    await page.locator('[data-callback-add]').click()
    await expect(card(page).getByText(words('hosts.problem.host'))).toBeVisible()
  }
  const first = await allowHost(page, 'https://ci.acme.test/hook')
  await expect(hostPart(page, 'ci.acme.test')).toContainText(words('hosts.sentTo', { host: 'ci.acme.test' }))
  await expect(hostPart(page, 'ci.acme.test')).toContainText(words('hosts.secretEnds', { end: first.slice(-4) }))
  await expect(hostPart(page, 'ci.acme.test')).toContainText(words('hosts.noCalls'))
  // shown once: neither the page nor the browser has it any more
  const dom = await page.evaluate(() => `${document.documentElement.outerHTML}${Array.from(document.querySelectorAll('input, textarea')).map(e => (e as HTMLInputElement).value).join('\n')}`)
  expect(dom.includes(first)).toBe(false)
  expect((await browserStorageText(page)).includes(first)).toBe(false)
  await card(page).getByLabel(words('hosts.field'), { exact: true }).fill('CI.acme.test')
  await page.keyboard.press('Enter')
  await expect(card(page).getByText(words('hosts.problem.there', { host: 'CI.acme.test' }))).toBeVisible()

  await hostPart(page, 'ci.acme.test').locator('[data-callback-renew]').click()
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="callback-renew"]' })
  await dialog(page, 'callback-renew').getByRole('button', { name: words('hosts.renewConfirm'), exact: true }).click()
  const second = await secretShown(page)
  expect(second).not.toBe(first)
  await expect(hostPart(page, 'ci.acme.test')).toContainText(/The secret of before signs too until .+\./)

  // a narrow window: nothing sticks out
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  await hostPart(page, 'ci.acme.test').locator('[data-callback-remove]').click()
  await dialog(page, 'callback-remove').getByRole('button', { name: words('hosts.removeConfirm'), exact: true }).click()
  await expect(hostPart(page, 'ci.acme.test')).toHaveCount(0)
  await page.reload()
  await expect(card(page)).toContainText(words('hosts.none'))

  // an editor: not the page, and not the routes without it
  const { request } = await signedInRequestContext('editor@acme.test')
  try {
    for (const path of ['callback-hosts', `api-tokens/${crypto.randomUUID()}/workspaces`]) expect((await request.get(`/api/v1/orgs/${org.id}/${path}`)).status()).toBe(403)
  } finally {
    await request.dispose()
  }
  // a token has no settings, whatever its person may do
  expect((await ask(org, editor, 'GET', '/callback-hosts')).status).toBe(401)
})

// ── with real workspaces ────────────────────────────────────────────────────

interface Heard { headers: Record<string, string>; text: string; body: CoworkThreadCallBody; answered: number }
/** A receiver on this machine that answers its first call with 500. */
async function receiver(): Promise<{ host: string; heard: Heard[]; server: Server }> {
  const heard: Heard[] = []
  const server = createServer((req, res) => {
    let text = ''
    req.on('data', chunk => { text += chunk })
    req.on('end', () => {
      const answered = heard.length === 0 ? 500 : 200
      heard.push({ headers: req.headers as Record<string, string>, text, body: JSON.parse(text), answered })
      res.writeHead(answered).end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { host: `127.0.0.1:${(server.address() as AddressInfo).port}`, heard, server }
}
const signed = (secret: string, { headers, text }: Heard) => headers['webhook-signature'] === `v1,${createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${text}`).digest('base64')}`

/** The shell program of the guide, word for word, with `answer` typed into it. */
async function runGuide(org: TestOrg, token: string, args: string[], answer: string, build: string): Promise<{ code: number | null; out: string; err: string }> {
  const page = readFileSync(join(REPO_ROOT, 'docs', 'cloud', 'api-threads.md'), 'utf8')
  const program = /^```sh\n([\s\S]*?)^```$/m.exec(page)![1]!
  const child = spawn('bash', ['-c', program, 'repair-build.sh', ...args], {
    env: { PATH: process.env.PATH, HOME: test.info().outputDir, NEXGILE_API: `${stack.web}/api/v1`, NEXGILE_ORG: org.id, NEXGILE_TOKEN: token, BUILD_ID: build },
  })
  let [out, err] = ['', '']
  child.stdout.on('data', chunk => { out += chunk })
  child.stderr.on('data', chunk => { err += chunk })
  child.stdin.end(`${answer}\n`)
  const code = await new Promise<number | null>(resolve => child.on('close', resolve))
  return { code, out, err }
}

test.describe('in a workspace container', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.describe.configure({ timeout: 600_000 })
  test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

  test('the program of the guide and a service token with a receiver: question, answer, report, pull request; reading wakes nothing @slow', async ({ page, org, fakeGithub, scriptedModel, addMember }, testInfo) => {
    const model = await scriptedModel(plays((body, done, text) => {
      const which = text.includes('second build') ? 'Second' : 'First'
      if (done === 0) return bash(body, note(which))
      if (done === 1) {
        const question = { text: 'Which name shall the pull request have?', suggestions: ['Notes', 'Build notes'] }
        return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'blocked', summary: 'Wrote the note.', did: 'Wrote the note.', waits_on: 'A name for the pull request.', question } }] }
      }
      if (done === 2) return bash(body, landingPush(body))
      if (done === 3) return bash(body, `gh pr create --base main --head ${threadBranchIn(toolResultTexts(body))} --title '${which}: ${text.includes('Build notes') && text.lastIndexOf('Build notes') > text.lastIndexOf('suggestions') ? 'Build notes' : 'Notes'}' --body 'A note.'`)
      if (done === 4) return report(body, `${which} note is written.`)
      return undefined
    }))
    const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model })
    const repo = installed.repositories[0]!.fullName
    await page.goto('about:blank')
    const stateOfWorkspace = async () => asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state)
    const sleep = async () => {
      await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } }))
      await expect.poll(stateOfWorkspace, { timeout: LONG }).toBe('stopped')
    }
    await sleep()
    await turnDoors(org, true)

    // the program of the guide, with the token of the owner
    const mine = await personalToken(org, org.owner.email, 'nightly')
    const ran = await runGuide(org, mine, [repo, 'Write a note into notes.txt.'], 'Build notes', 'build-1')
    expect(ran.err).toBe('Which name shall the pull request have? Notes / Build notes\n')
    const [first] = await fakeGithub.pullRequests(repo)
    expect(first).toMatchObject({ state: 'open' })
    expect(ran).toMatchObject({ code: 0, out: expect.stringMatching(new RegExp(`^First note is written\\.\\nhttps?://\\S+/pull/${first!.number}\\n$`)) })
    // the same build again starts nothing
    expect((await runGuide(org, mine, [repo, 'Write a note into notes.txt.'], 'Build notes', 'build-1')).out).toBe(ran.out)
    expect((await ask<{ items: CoworkThread[] }>(org, mine, 'GET', '/threads')).body.items).toHaveLength(1)

    // a service token, made on the page with its workspace, and a receiver whose host is allowed there
    const { host, heard, server } = await receiver()
    try {
      await openTokens(page, org)
      const secret = await allowHost(page, host)
      await page.locator('[data-org-tokens-create]').click()
      const making = dialog(page, 'create-token')
      await making.getByLabel(en('web.apiTokens.create.name'), { exact: true }).fill('CI')
      await making.locator('[data-create-token-role]').selectOption('editor')
      for (const scope of THREADS) await making.locator(`[data-create-token-scope="${scope}"] input[type="checkbox"]`).check()
      await making.getByRole('button', { name: en('web.apiTokens.create.submit'), exact: true }).click()
      const ci = await dialog(page, 'token-reveal').locator('[data-token-reveal-value]').inputValue()
      expect(ci).toMatch(/^ngs_/)
      const body = { repository: repo, task: 'Write a note into notes.txt for the second build.', title: 'Second build', openPullRequest: true, callbackUrl: `http://${host}/hook?key=of-the-receiver` }
      // before somebody names a workspace it may start nothing
      expect((await ask(org, ci, 'POST', '/threads', body)).status).toBe(403)
      await dialog(page, 'token-reveal').getByRole('button', { name: en('web.apiTokens.reveal.close'), exact: true }).click()
      await dialog(page, 'token-reveal-confirm').getByRole('button', { name: en('web.apiTokens.reveal.done'), exact: true }).click()
      await expect(dialog(page, 'token-workspaces')).toBeVisible()
      await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="token-workspaces"]' })
      await dialog(page, 'token-workspaces').getByLabel(workspace.name, { exact: true }).check()
      await testInfo.attach('token-workspaces.png', { body: await page.screenshot(), contentType: 'image/png' })
      await dialog(page, 'token-workspaces').locator('[data-token-workspaces-save]').click()
      await expect(page.locator('dialog[open]')).toHaveCount(0)

      const started = await ask(org, ci, 'POST', '/threads', body, 'build-2')
      expect(started).toMatchObject({ status: 202, body: { state: 'queued', service: true, from: 'CI', person: { userId: org.owner.userId }, workspace: { id: workspace.id } } })
      const id = started.body.id
      await expect.poll(() => heard.some(one => one.body.data.to === 'needs_you'), { timeout: LONG }).toBe(true)
      expect((await ask(org, ci, 'POST', `/threads/${id}/messages`, { answer: 'Notes' }, 'answer-2')).status).toBe(202)
      await expect.poll(() => heard.some(one => one.body.data.to === 'finished' && one.body.data.thread.pullRequest), { timeout: LONG }).toBe(true)
      const ended = (await ask(org, ci, 'GET', `/threads/${id}`)).body
      expect(ended).toMatchObject({ state: 'finished', report: 'Second note is written.', pullRequest: { state: 'open' } })

      // each change once, the first one a second time with the same id; every one signed
      await expect.poll(() => new Set(heard.map(one => one.body.data.version)).has(ended.version), { timeout: 30_000 }).toBe(true)
      expect(heard.every(one => signed(secret, one))).toBe(true)
      expect(heard.filter(one => one.headers['webhook-id'] === heard[0]!.headers['webhook-id']).map(one => one.answered)).toEqual([500, 200])
      const ids = heard.filter(one => one.answered === 200).map(one => one.headers['webhook-id'])
      expect(new Set(ids).size).toBe(ids.length)
      const versions = heard.filter(one => one.answered === 200).map(one => one.body.data.version)
      expect(new Set(versions).size).toBe(versions.length)

      // the page shows them, and the thread is one of the service token
      await page.reload()
      await expect(hostPart(page, host).locator('[data-callback-call]').first()).toBeVisible()
      await expect(hostPart(page, host).locator('tbody')).toContainText('working → needs_you')
      await expect(hostPart(page, host).locator('tbody')).toContainText(/500, again after \d+ s: 200/)
      await expectNoSeriousViolations(page)
      await hostPart(page, host).scrollIntoViewIfNeeded()
      await testInfo.attach('changes-sent.png', { body: await page.screenshot(), contentType: 'image/png' })

      // a viewer of the workspace reads it, and changes nothing
      await addMember(org, 'viewer@acme.test', 'viewer')
      const viewer = await personalToken(org, 'viewer@acme.test', 'eyes', ['threads:read'])
      expect((await ask(org, viewer, 'GET', `/threads/${id}`)).status).toBe(404)
      expect((await ask(org, viewer, 'POST', `/threads/${id}/stop`)).status).toBe(403)

      // what was written and changed comes from the workspace; once it sleeps, nothing wakes it for that
      const messages = `/threads/${id}/messages`
      expect((await ask<{ state: string; items: Array<{ from: string; text: string }> }>(org, ci, 'GET', messages)).body).toMatchObject({ state: 'read', items: expect.arrayContaining([expect.objectContaining({ from: 'person', text: 'Notes' })]) })
      expect((await ask(org, ci, 'GET', `/threads/${id}/changes`)).body).toMatchObject({ state: 'read', items: [{ path: 'notes.txt', status: 'added' }] })
      await sleep()
      expect((await ask(org, ci, 'GET', messages)).body).toMatchObject({ state: 'asleep' })
      expect((await ask(org, ci, 'GET', `/threads/${id}`)).body).toMatchObject({ state: 'finished', report: 'Second note is written.' })
      expect(await stateOfWorkspace()).toBe('stopped')

      // the token is revoked: nothing more is read, and nobody hears of the thread
      await page.locator('tr[data-row-key]').filter({ hasText: 'CI' }).locator('[data-org-token-revoke]').click()
      await dialog(page, 'revoke-org-token').getByRole('button', { name: en('web.apiTokens.revoke.confirm'), exact: true }).click()
      await expect.poll(async () => (await ask(org, ci, 'GET', `/threads/${id}`)).status).toBe(401)
    } finally {
      server.close()
    }
  })
})
