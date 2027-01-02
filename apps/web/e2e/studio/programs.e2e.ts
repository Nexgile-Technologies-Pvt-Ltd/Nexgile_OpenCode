/**
 * The page "Studio for programs" (OPN-1, docs/agents/studio-for-programs.md) on the local stack, with the switch `studio.gaps.opn`:
 *
 * - Somebody makes a token there and gives it to a build: the request that the page shows, and the script that it offers, are run as they are,
 *   by a real shell with a real curl, and send a package to a project.
 * - The whole way: an expert makes a project in Studio, and from then on a build sends it. A mistake is named with its file and line, the tests run in
 *   a real Runtime, people approve the map and the release, and the Runtime works with what the build has sent. The model behind it follows a script.
 * - The rights that are ticked: what the role does not allow, what the dialog offers, and that they outlive a sign-in again, a reload and a
 *   second tab. The way with the keyboard alone, with axe in both themes, at every width.
 * - A copy that the browser refuses, an answer that is lost, late or an error, how fast the page is there, and the page with the switch off.
 *
 * What a token may do is tested in apps/platform-api/src/studio/programs/__tests__.
 */
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { GUARD_GUIDE, guardExample, INSTALL_LINES, librariesFor, memoryExample, PROGRAM_LIBRARIES, PROGRAM_LIBRARIES_FILES, PROGRAM_LIBRARIES_GUIDE, PROGRAM_LIBRARY_NAMES, programExample, type ProgramLibrary } from '@nexgile/agent-spec/program-libraries'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { freshOwner } from '../support/notifications.ts'
import { atProvider, STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { filesOf } from './support/code.ts'
import { Hands } from './support/hands.ts'
import { example, makeProject } from './support/projects.ts'
import { approveAll, releasesPath } from './support/releases.ts'
import { startProgram, type RuntimeProgram } from './support/runtime-program.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, studioPaths, type StudioOrg } from './support/studio.ts'

// A person makes at most ten tokens in an hour, so each test has one of its own
test.use({ orgOwner: freshOwner('programs') })

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'opn', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'opn', false)
  await leaveStudio(page, org)
})

const TOKEN = /^ngp_[A-Za-z0-9_-]{49}$/
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const programsPath = (org: StudioOrg) => `${studioPaths.home(org.slug)}/programs`
const view = (page: Page) => page.locator('[data-studio-programs][data-ready]')
const right = (page: Page, name: string) => view(page).getByRole('checkbox', { name, exact: true })
const makeButton = (page: Page) => page.locator('[data-programs-make]')
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="create-token"]')
const revealed = (page: Page) => page.locator('[data-token-reveal-value]')
const textOf = (page: Page) => page.locator('[data-programs-text] code').textContent().then((text) => text!)
const tab = (page: Page, name: 'request' | 'script' | 'github' | 'gitlab' | 'azure') => page.getByRole('tab', { name: en(`studio.programs.build.${name}`), exact: true })
const ticked = (page: Page) => view(page).getByRole('checkbox').evaluateAll((boxes) => boxes.filter((box) => (box as HTMLInputElement).checked).length)

/** What is too small for a thumb: under 24 by 24 px, with the label that can be pressed too. */
const tooSmall = (within: Locator) =>
  within.locator('a:visible, button:visible, input:visible, select:visible').evaluateAll((all) => all.flatMap((one) => {
    const { width, height } = (one.closest('label') ?? one).getBoundingClientRect()
    return width < 24 || height < 24 ? [`${one.textContent} ${Math.round(width)}x${Math.round(height)}`] : []
  }))

async function openPrograms(page: Page, org: StudioOrg, query = ''): Promise<void> {
  await page.goto(`${programsPath(org)}${query}`)
  await expect(view(page)).toBeVisible()
}

async function makeToken(page: Page, name: string): Promise<string> {
  await makeButton(page).click()
  await dialog(page).getByLabel(en('web.apiTokens.create.name'), { exact: true }).fill(name)
  await dialog(page).locator('[data-create-token-submit]').click()
  await expect(revealed(page)).toHaveValue(TOKEN)
  const token = await revealed(page).inputValue()
  await page.locator('[data-token-reveal-close]').click()
  await page.locator('[data-token-reveal-done]').click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  return token
}

/** A repository with the package in `agents/refunds`, as the examples have it. */
function repository(files: { path: string; content: string }[]): string {
  const folder = mkdtempSync(join(tmpdir(), 'programs-'))
  for (const { path, content } of files) {
    const at = join(folder, 'agents/refunds', path)
    mkdirSync(dirname(at), { recursive: true })
    writeFileSync(at, content)
  }
  return folder
}
/** Runs it as a build server does. The local stack is not reached through a proxy. */
async function shell(folder: string, command: string, env: Record<string, string>): Promise<{ code: number | null; out: string; err: string }> {
  const local = 'localhost,127.0.0.1,::1'
  const program = spawn('sh', ['-c', command], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'], timeout: 150_000, env: { PATH: process.env.PATH!, HOME: folder, no_proxy: local, NO_PROXY: local, ...env } })
  let [out, err] = ['', '']
  program.stdout.on('data', (text: Buffer) => { out += text.toString() })
  program.stderr.on('data', (text: Buffer) => { err += text.toString() })
  const code = await new Promise<number | null>((done, fail) => program.on('close', done).on('error', fail))
  return { code, out, err }
}

test('a person makes a token, and a build sends a package with what the page gives them', async ({ page, org, browserName, context }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const folder = repository(example('refund').map((file) => (file.path === 'agent-package.yaml' ? { ...file, content: `# made by a build\n${file.content}` } : file)))
  try {
    // from the start page of Studio
    await page.goto(studioPaths.home(org.slug))
    await page.getByRole('link', { name: en('studio.home.programs'), exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`${programsPath(org)}$`))
    await expect(page.getByRole('heading', { level: 1, name: en('studio.programs.title') })).toBeFocused()
    await expect(page.locator('[data-programs-people]')).toHaveCount(12)
    // An organisation without the company map is not told of it (#2424)
    await expect(page.locator('[data-programs-people="company_map"]')).toHaveCount(0)
    await shot(page, 'programs-1440')

    // read and write are ticked, and a release is asked for by whoever wants it
    await expect(right(page, 'studio:read')).toBeChecked()
    await expect(right(page, 'studio:write')).toBeChecked()
    await expect(right(page, 'studio:release')).not.toBeChecked()
    await makeButton(page).click()
    const scopes = dialog(page).locator('[data-create-token-scope]')
    expect(await scopes.evaluateAll((all) => all.map((one) => [one.getAttribute('data-create-token-scope'), one.querySelector('input')!.checked]))).toEqual([['studio:read', true], ['studio:write', true], ['studio:release', false]])
    await shot(page, 'programs-dialog')
    await dialog(page).getByRole('button', { name: en('cloud.common.cancel') }).click()
    await expect(makeButton(page)).toBeFocused()

    const token = await makeToken(page, 'Build server')
    await expect(makeButton(page)).toBeFocused()
    expect([await page.content(), await browserStorageText(page), page.url()].join('\n')).not.toContain(token)

    // the request of the page, as it is there
    const request = await textOf(page)
    expect(request).toContain(`${stack.web}/api/v1/orgs/${org.id}/studio`)
    if (browserName === 'chromium') {
      await page.locator('[data-programs-copy="text"]').click()
      await expect(page.locator('[data-programs-build] [data-programs-copied]')).toHaveText(en('studio.programs.build.wasCopied'))
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(request)
    }
    // a person made the project, so the first build says that it takes the place of what is there
    const refused = await shell(folder, request, { ID: project.id, TOKEN: token })
    expect(JSON.parse(refused.out)).toMatchObject({ error: { code: 'conflict', message: expect.stringContaining('"newest"') } })
    const sent = await shell(folder, `${request.trimEnd()} -F base=newest`.replace('build-4711', 'build-4712'), { ID: project.id, TOKEN: token })
    expect(sent.code, sent.err).toBe(0)
    const answer = JSON.parse(sent.out) as Record<string, unknown>
    // what the page says about the answer is what comes
    const shown = JSON.parse((await page.locator('[data-programs-answer]').textContent())!.replace(/^201\s/, '')) as Record<string, object>
    expect(answer).toMatchObject({ version: 2, saved: true, check: shown.check! })
    for (const [name, value] of Object.entries(shown)) expect([name, Object.keys(typeof value === 'object' ? value : {}).filter((key) => !(key in (answer[name] as object)))]).toEqual([name, []])

    // the script, from the button that gives the file
    await tab(page, 'script').click()
    const download = page.waitForEvent('download')
    await page.locator('[data-programs-download]').click()
    const file = await download
    expect(file.suggestedFilename()).toBe('send-to-studio.sh')
    mkdirSync(join(folder, 'ci'))
    await file.saveAs(join(folder, 'ci/send-to-studio.sh'))
    chmodSync(join(folder, 'ci/send-to-studio.sh'), 0o644)
    expect(readFileSync(join(folder, 'ci/send-to-studio.sh'), 'utf8')).toBe(await textOf(page))
    const url = (await page.locator('[data-programs-address]').textContent())!
    const broken = join(folder, 'agents/refunds/workflows/refund.yaml')
    writeFileSync(broken, `${readFileSync(broken, 'utf8')}\nnobody_knows: 1\n`)
    const checked = await shell(folder, 'sh ci/send-to-studio.sh agents/refunds 4712', { STUDIO_URL: url, STUDIO_PROJECT: project.id, STUDIO_TOKEN: token, STUDIO_UNTIL: 'check' })
    expect([checked.code, `${checked.out}${checked.err}`]).toEqual([1, expect.stringMatching(/agents\/refunds\/workflows\/refund\.yaml:\d+: /)])

    // each version says with which token it came
    await page.goto(`${studioPaths.home(org.slug)}/projects/${project.id}/versions`)
    await expect(page.getByText('Build server').first()).toBeVisible()
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('an expert begins a project in Studio, a build takes it on, people approve it, and a Runtime works with what the build has sent', async ({ page, org, addMember, browser }) => {
  test.setTimeout(300_000)
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'admin@acme.test', 'admin')
  const windowOf = async (email: string, path: string) => {
    const one = await (await browser.newContext()).newPage()
    await signInAs(one, email, path, { fresh: true })
    return one
  }
  const expert = await windowOf('editor@acme.test', studioPaths.home(org.slug))
  let [runtime, folder]: [RuntimeProgram | null, string | null] = [null, null]
  try {
    // ── the expert takes the template for a refund, and makes a token with all three rights
    await expert.locator('[data-studio-new]').click()
    const template = expert.getByRole('dialog', { name: en('studio.projects.new') })
    await template.getByLabel(en('studio.projects.title')).fill('Refund a customer')
    await template.getByRole('radio', { name: 'Fixed flow', exact: true }).click()
    await expert.keyboard.press('Enter')
    await expect(expert.locator('[data-step="book"]')).toBeVisible()
    const project = { id: /projects\/([0-9a-f-]{36})/.exec(expert.url())![1]! }
    folder = repository([...(await filesOf(expert, org, project)).files].map(([path, content]) => ({ path, content })))
    const at = (path: string) => join(folder!, 'agents/refunds', path)
    const change = (path: string, from: string, to: string) => {
      const before = readFileSync(at(path), 'utf8')
      expect(before.split(from)).toHaveLength(2)
      writeFileSync(at(path), before.replace(from, to))
    }
    await openPrograms(expert, org, '?rights=read,write,release&example=script')
    mkdirSync(join(folder, 'ci'))
    writeFileSync(join(folder, 'ci/send-to-studio.sh'), await textOf(expert))
    const settings = { STUDIO_URL: (await expert.locator('[data-programs-address]').textContent())!, STUDIO_PROJECT: project.id, STUDIO_TOKEN: await makeToken(expert, 'Pipeline of refunds') }
    const build = (number: number, more: Record<string, string> = {}) => shell(folder!, `sh ci/send-to-studio.sh agents/refunds ${number} "$MESSAGE"`, { ...settings, MESSAGE: `Build ${number}`, ...more })

    // ── the owner makes the key, and connects the Runtime of the company
    await signInAs(page, org.owner.email, releasesPath(org, project, { page: 'key' }), { fresh: true })
    await page.getByLabel('Name of the key').fill('Key of 2027')
    await page.getByRole('button', { name: 'Make the key' }).click()
    const publicKey = test.info().outputPath('public-key.pem')
    writeFileSync(publicKey, await page.locator('[data-signing-key]').first().getByText('-----BEGIN PUBLIC KEY-----').innerText())
    await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
    await page.locator('[data-connect-runtime]').click()
    const connect = page.locator('[data-settings-dialog="studio-connect-runtime"]')
    await connect.getByLabel(en('studio.runtimes.name')).fill('Head office')
    await page.keyboard.press('Enter')
    const [, code] = /^studio pair --code (\S+)$/.exec(await page.locator('[data-told="command"] dd').first().innerText())!
    runtime = startProgram('customer-runtime-program.ts', [stack.api, code!, publicKey])
    await runtime.says('ready')
    await expect(connect.locator('[data-pairing="connected"]')).toBeVisible({ timeout: 10_000 })
    // it says a moment later that it takes tests
    await expect.poll(async () => (await platformClient(page.request).call('studio.releases.page', { params: { orgId: org.id, projectId: project.id } })).tests.places.length, { timeout: 60_000 }).toBeGreaterThan(0)

    const newest = async () => (await platformClient(page.request).call('studio.versions.list', { params: { orgId: org.id, projectId: project.id } })).versions[0]!.version

    // ── the first build has a mistake: the file, the line, and nothing is kept
    change('agent-package.yaml', 'version: "0.1.0"', 'version: "1.0.0"')
    const line = readFileSync(at('ontology/actions/book-refund.yaml'), 'utf8').split('\n').findIndex((one) => one.includes('${input.amount} > 500')) + 1
    change('ontology/actions/book-refund.yaml', '${input.amount} > 500', '${input.amount} >')
    const mistake = await build(1, { STUDIO_BASE: 'newest' })
    expect([mistake.code, mistake.err]).toEqual([1, expect.stringContaining(`agents/refunds/ontology/actions/book-refund.yaml:${line}: `)])

    // ── with another limit the tests fail: it says which
    change('ontology/actions/book-refund.yaml', '${input.amount} >', '${input.amount} > 300')
    const failed = await build(2, { STUDIO_BASE: 'newest' })
    expect([failed.code, failed.err, failed.out]).toEqual([1, expect.stringContaining('The tests do not allow a release.'), expect.stringContaining('Exactly 500 euros needs no second person')])

    // ── repaired they pass, and people still have to say yes to the map
    change('ontology/actions/book-refund.yaml', '${input.amount} > 300', '${input.amount} > 500')
    const passed = await build(3)
    expect([passed.code, passed.out, passed.err]).toEqual([1, expect.stringContaining('report: passed'), expect.stringContaining('missing: ')])
    const second = await windowOf('admin@acme.test', releasesPath(org, project))
    await approveAll(org, project, [second.request, page.request])

    // ── the same files once more: the approvals stay, there is no other version, and now the release is asked for
    const approved = await newest()
    const asked = await build(4)
    expect([asked.code, asked.err]).toEqual([0, ''])
    const said = (word: string, { out }: { out: string }) => new RegExp(`^${word}: (\\S+)$`, 'm').exec(out)![1]!
    expect([said('version', asked), await newest()]).toEqual([String(approved), approved])
    expect(approved).toBeGreaterThan(Number(said('version', passed)))
    const release = said('release', asked)
    const follow = async (until: string, wait = 0) => JSON.parse((await shell(folder!, `curl -s "$STUDIO_URL/projects/$STUDIO_PROJECT/releases/${release}/progress?until=${until}&wait=${wait}" -H "Authorization: Bearer $STUDIO_TOKEN"`, settings)).out) as { step: string; isReached: boolean }
    expect(await follow('published')).toMatchObject({ step: 'asked', isReached: false })
    // the token can do nothing about that, also not with all its rights
    for (const what of ['approve', 'sign']) {
      const { out } = await shell(folder, `curl -s -o /dev/null -w '%{http_code}' -X POST "$STUDIO_URL/projects/$STUDIO_PROJECT/releases/${release}/${what}" -H "Authorization: Bearer $STUDIO_TOKEN" -H 'Content-Type: application/json' -d '{}'`, settings)
      expect([what, out]).toEqual([what, '401'])
    }

    // ── a second person approves, an owner signs, and the build that waits hears of it
    await second.goto(releasesPath(org, project, { release }))
    await second.locator('[data-release-words="review"]').fill('I read the change and the tests.')
    await second.locator('[data-approve]').click()
    await expect(second.locator('article[data-release]')).toHaveAttribute('data-state', 'approved')
    const waiting = follow('published', 45)
    await page.goto(releasesPath(org, project, { release }))
    await page.locator('[data-sign-release]').click()
    expect(await waiting).toMatchObject({ step: 'published', isReached: true })
    expect(JSON.parse(await runtime.says('worked', 60_000))).toMatchObject({ version: '1.0.0' })
    expect(await follow('working', 45)).toMatchObject({ step: 'working', isReached: true })
    await page.screenshot({ path: test.info().outputPath('published.png'), fullPage: true })
    // who asked for it: the person, with the name of the token
    await expect(page.getByText('Pipeline of refunds').first()).toBeVisible()
  } finally {
    if (folder) rmSync(folder, { recursive: true, force: true })
    await runtime?.close()
  }
})

test('the ticked rights and the open example are still there after a sign-in again, a reload and in a second tab', async ({ page, org, consoleGuard, context }) => {
  consoleGuard.allow(/status of 401/)
  await openPrograms(page, org)
  await right(page, 'studio:write').uncheck()
  await right(page, 'studio:release').check()
  await tab(page, 'gitlab').click()
  await expect(page).toHaveURL(`${stack.web}${programsPath(org)}?rights=read%2Crelease&example=gitlab`)

  await page.route(/\/me\/api-tokens$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'reauth_required', message: 'Sign in again.', requestId: 'req_e2e_reauth', details: { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' } } }) })
  })
  const signIn = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/v1/auth/sign-in')
  await makeButton(page).click()
  await dialog(page).getByLabel(en('web.apiTokens.create.name'), { exact: true }).fill('Late')
  await dialog(page).locator('[data-create-token-submit]').click()
  const back = new URL((await signIn).url()).searchParams.get('returnTo')!
  await page.unroute(/\/me\/api-tokens$/)
  // a tab that is still on its way there cannot go elsewhere in Firefox
  await atProvider(page)

  const second = await context.newPage()
  for (const one of [page, second]) {
    await one.goto(back)
    // where the token was being made, its form is open again with what was typed, and the other tab knows nothing of it
    await expect(dialog(one)).toHaveCount(one === page ? 1 : 0)
    await expect(view(one)).toBeVisible()
    await expect(right(one, 'studio:read')).toBeChecked()
    await expect(right(one, 'studio:write')).not.toBeChecked()
    await expect(right(one, 'studio:release')).toBeChecked()
    await expect(tab(one, 'gitlab')).toHaveAttribute('aria-selected', 'true')
  }
  await second.close()
  const name = dialog(page).getByLabel(en('web.apiTokens.create.name'), { exact: true })
  const days = dialog(page).locator('[data-create-token-expiry]')
  await expect(name).toHaveValue('Late')
  await days.selectOption('30')
  await page.reload()
  await expect(name).toHaveValue('Late')
  await expect(days).toHaveValue('30')
  expect(await dialog(page).locator('input[type="checkbox"]:checked').count()).toBe(2)
  await dialog(page).locator('[data-create-token-submit]').click()
  await expect(revealed(page)).toHaveValue(TOKEN)
  // made, so nothing waits any more, and the token itself is kept nowhere
  await page.reload()
  await expect(view(page)).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  // whoever cancels takes back what they typed
  await makeButton(page).click()
  await expect(name).toHaveValue('')
  await name.fill('Never mind')
  await page.keyboard.press('Escape')
  await expect(makeButton(page)).toBeFocused()
  await makeButton(page).click()
  await expect(name).toHaveValue('')
  await page.keyboard.press('Escape')
  // away from the page, and back and forward in the browser
  await page.getByRole('main').getByRole('link', { name: en('studio.project.back'), exact: true }).click()
  await expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
  await page.goBack()
  await expect(right(page, 'studio:write')).not.toBeChecked()
  await expect(tab(page, 'gitlab')).toHaveAttribute('aria-selected', 'true')
  await page.goForward()
  await expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
  // an address that says something else is no reason to fail
  await openPrograms(page, org, '?rights=everything,,approve&example=%3Cb%3E')
  expect(await ticked(page)).toBe(0)
  await expect(tab(page, 'request')).toHaveAttribute('aria-selected', 'true')
})

test('answers that take five seconds, one that fails, and pressing again meanwhile: one token, and what was typed stays', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  await openPrograms(page, org)
  let asked = 0
  await page.route(/\/me\/api-tokens$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    asked += 1
    const isFirst = asked === 1
    await new Promise((done) => setTimeout(done, 5_000))
    if (!isFirst) return route.fallback()
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'Something went wrong.', requestId: 'req_e2e_500' } }) })
  })
  await makeButton(page).click()
  const name = dialog(page).getByLabel(en('web.apiTokens.create.name'), { exact: true })
  const make = dialog(page).locator('[data-create-token-submit]')
  await name.fill('Slow')
  for (const time of [1, 2]) {
    await name.press('Enter')
    await expect(make).toHaveText(en('web.apiTokens.create.creating'))
    await expect(make).toBeDisabled()
    // Enter once more, and Escape: neither asks twice, nor hides an answer that is still to come
    await name.press('Enter')
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toBeVisible()
    if (time === 1) {
      await expect(dialog(page).locator('[data-create-token-problem]')).toContainText('req_e2e_500', { timeout: 10_000 })
      await expect(name).toHaveValue('Slow')
    }
  }
  await expect(revealed(page)).toHaveValue(TOKEN, { timeout: 10_000 })
  expect(asked).toBe(2)

  // the page itself, when each answer takes that long: it says that it is working, not that it is turned off, and then it is there
  await page.route(/\/api\/v1\//, async (route) => {
    await new Promise((done) => setTimeout(done, 5_000))
    await route.fallback()
  })
  await page.goto(programsPath(org))
  await expect(page.getByText(en('studio.programs.loading'))).toBeVisible({ timeout: 20_000 })
  await shot(page, 'programs-slow')
  await expect(view(page)).toBeVisible({ timeout: 40_000 })
  await page.unroute(/\/api\/v1\//)
})

test('a viewer may tick only what the role allows', async ({ page, org, addMember, signInAs }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', `${programsPath(org)}?rights=read,write,release`)
  await expect(right(page, 'studio:read')).toBeChecked()
  for (const name of ['studio:write', 'studio:release']) {
    await expect(right(page, name)).toBeDisabled()
    await expect(right(page, name)).not.toBeChecked()
    await expect(right(page, name)).toHaveAccessibleDescription(new RegExp(en('web.apiTokens.create.roleNotAllowed').replace('.', '\\.')))
  }
  await expectNoSeriousViolations(page)
  await shot(page, 'programs-viewer')
  await makeButton(page).click()
  await expect(dialog(page).locator('input[type="checkbox"]:enabled')).toHaveCount(1)
  await expect(dialog(page).locator('input[type="checkbox"]:checked')).toHaveCount(1)
})

test('with the keyboard alone, in both themes and at every width', async ({ page, org, browserName, context }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  await openPrograms(page, org)
  const hands = new Hands(page, false)
  await hands.mark(right(page, 'studio:release'))
  await expect(right(page, 'studio:release')).toBeChecked()
  await hands.reach(tab(page, 'request'))
  for (const name of ['script', 'github', 'gitlab', 'azure', 'request'] as const) {
    await page.keyboard.press('ArrowRight')
    await expect(tab(page, name)).toBeFocused()
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true')
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await expect(page.getByRole('tabpanel', { name: en(`studio.programs.build.${name}`) })).toBeVisible()
  }
  await page.keyboard.press('End')
  await expect(tab(page, 'azure')).toBeFocused()
  await hands.press(page.locator('[data-programs-to-script]'))
  await expect(tab(page, 'script')).toBeFocused()
  await hands.press(makeButton(page))
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(makeButton(page)).toBeFocused()

  for (const example of ['request', 'github'] as const) {
    await tab(page, example).click()
    for (const [width, height] of [[1440, 900], [1280, 800], [1024, 768], [720, 450], [390, 844], [320, 568]] as const) {
      await page.setViewportSize({ width, height })
      await expect(() => expectNoSidewaysScroll(page, `${example} at ${width} px`)).toPass({ timeout: 5_000 })
      await shot(page, `programs-${example}-${width}`)
      if (width >= 400) continue
      expect(await tooSmall(page.locator('main')), `${example} at ${width} px`).toEqual([])
      await makeButton(page).click()
      await expect(dialog(page)).toBeVisible()
      await expectNoSidewaysScroll(page, `the dialog at ${width} px`)
      expect(await tooSmall(dialog(page)), `the dialog at ${width} px`).toEqual([])
      await shot(page, `programs-dialog-${width}`)
      await page.keyboard.press('Escape')
    }
  }
  // whoever wants less movement gets none
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await makeButton(page).click()
  await expect(dialog(page)).toBeVisible()
  // the platform's style ends each movement at once, instead of taking it away
  const moves = await page.evaluate(() => document.getAnimations().map((one) => ({ of: (one.effect as KeyframeEffect).target?.className.toString().slice(0, 80), lasts: Number(one.effect!.getComputedTiming().endTime) })))
  expect(moves.filter(({ lasts }) => lasts > 10)).toEqual([])
  await page.keyboard.press('Escape')
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'programs-dark')
})

test('a copy that the browser refuses, and a token whose answer is lost', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED|NetworkError|Load failed|status of 500/)
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) }, configurable: true }))
  await openPrograms(page, org)
  await page.locator('[data-programs-copy="text"]').click()
  await expect(page.locator('[data-programs-build] [data-programs-copied]')).toHaveText(en('studio.programs.build.copyFailed'))
  // another example begins without the words about the one before
  await tab(page, 'azure').click()
  await expect(page.locator('[data-programs-build] [data-programs-copied]')).toHaveText('')

  await page.route(/\/me\/api-tokens$/, (route) => (route.request().method() === 'POST' ? route.abort('failed') : route.fallback()))
  await makeButton(page).click()
  await dialog(page).getByLabel(en('web.apiTokens.create.name'), { exact: true }).fill('Über <b>名前 🤖')
  await dialog(page).locator('[data-create-token-submit]').click()
  await expect(dialog(page).locator('[data-create-token-problem]')).toBeVisible()
  await page.unroute(/\/me\/api-tokens$/)
  await dialog(page).locator('[data-create-token-submit]').click()
  await expect(revealed(page)).toHaveValue(TOKEN)
  await expect(page.locator('dialog[open] h2')).toContainText('Über <b>名前 🤖')
})

test('the libraries for programs that start runs: a run in each language, to copy, and what is open stays in the address', async ({ page, org, browserName, context, consoleGuard }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  consoleGuard.allow(/ERR_FAILED|NetworkError|Load failed/)
  await openPrograms(page, org)
  const card = page.locator('[data-programs-libraries]')
  const library = (name: ProgramLibrary) => card.getByRole('tab', { name: PROGRAM_LIBRARY_NAMES[name], exact: true })
  const said = card.getByRole('status')
  await expect(card.getByRole('heading', { level: 2, name: en('studio.programs.libraries.title'), exact: true })).toBeVisible()
  await expect(card).toContainText(en('studio.programs.libraries.again'))
  await expect(card).toHaveAttribute('data-programs-libraries', 'python')

  // with the keyboard alone, there and back again past the ends
  const hands = new Hands(page, false)
  await hands.reach(library('python'))
  for (const [press, name] of [['ArrowRight', 'typescript'], ['ArrowRight', 'java'], ['ArrowRight', 'csharp'], ['ArrowRight', 'python'], ['ArrowLeft', 'csharp'], ['Home', 'python'], ['End', 'csharp'], ['ArrowLeft', 'java']] as const) {
    await page.keyboard.press(press)
    await expect(library(name)).toBeFocused()
    await expect(library(name)).toHaveAttribute('aria-selected', 'true')
    await expect(card.getByRole('tabpanel', { name: PROGRAM_LIBRARY_NAMES[name], exact: true })).toBeVisible()
    expect(await card.locator('[data-programs-library]').evaluate((element) => element.textContent)).toBe(programExample(name))
  }
  await expectNoSeriousViolations(page)

  // the one card says nothing about the other
  await card.locator('[data-programs-copy="library"]').click()
  await expect(said).toHaveText(en('studio.programs.build.wasCopied'))
  await expect(page.locator('[data-programs-build] [data-programs-copied]')).toHaveText('')
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(programExample('java'))
  await tab(page, 'gitlab').click()
  await library('typescript').click()
  await expect(said).toHaveText('')
  expect(new URL(page.url()).search).toBe('?library=typescript&example=gitlab')
  await page.reload()
  await expect(library('typescript')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'gitlab')).toHaveAttribute('aria-selected', 'true')
  // an address that names none that there is
  await page.goto(`${programsPath(org)}?library=ruby%22%3E%3Cb%3E`)
  await expect(library('python')).toHaveAttribute('aria-selected', 'true')

  // the way to get one: the one line as soon as a registry has it, and always the way with a file
  const { version, lines } = librariesFor(null)
  await expect(card.locator('[data-programs-library-line]')).toHaveText(version === null ? [] : [INSTALL_LINES.python(version)])
  await expect(card.locator('[data-programs-libraries-none]')).toHaveCount(version === null ? 1 : 0)
  await expect(page.locator('[data-programs-library-versions] tbody tr')).toHaveCount(lines.length)
  const file = card.locator('[data-programs-libraries-file]')
  await expect(file).toHaveAttribute('href', PROGRAM_LIBRARIES_FILES)
  await expect(file).toHaveAttribute('rel', /noopener/)
  const guide = card.locator('[data-programs-libraries-guide]')
  await expect(guide).toHaveAttribute('href', PROGRAM_LIBRARIES_GUIDE)
  await expect(guide).toHaveAttribute('rel', /noopener/)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const [width, height] of [[1440, 900], [1280, 800], [1024, 768], [720, 450], [390, 844], [320, 568]] as const) {
      await page.setViewportSize({ width, height })
      for (const name of PROGRAM_LIBRARIES) {
        await library(name).click()
        await expect(() => expectNoSidewaysScroll(page, `${name} at ${width} px`)).toPass({ timeout: 5_000 })
      }
      if (width < 400) expect(await tooSmall(card), `the libraries at ${width} px`).toEqual([])
      await shot(page, `libraries-${colorScheme}-${width}`)
    }
    await expectNoSeriousViolations(page)
  }
})

test('how a program tells agents what it knows stands beside each language, and only with the part Memory', async ({ page, org, browserName, context }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  const memory = page.locator('[data-programs-memory]')
  await setGaps(page.request, org, 'mem', false)
  await openPrograms(page, org)
  await expect(page.locator('[data-programs-library]')).toBeVisible()
  await expect(memory).toHaveCount(0)
  await setGaps(page.request, org, 'mem', true)
  await page.reload()
  await expect(memory.getByRole('heading', { level: 3, name: en('studio.programs.libraries.memory'), exact: true })).toBeVisible()
  const card = page.locator('[data-programs-libraries]')
  for (const name of PROGRAM_LIBRARIES) {
    await card.getByRole('tab', { name: PROGRAM_LIBRARY_NAMES[name], exact: true }).click()
    expect(await memory.locator('[data-programs-memory-example]').evaluate((element) => element.textContent)).toBe(memoryExample(name))
    await memory.locator('[data-programs-copy="memory"]').press('Enter')
    await expect(card.getByRole('status')).toHaveText(en('studio.programs.build.wasCopied'))
    if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(memoryExample(name))
  }
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const [width, height] of [[1440, 900], [390, 844], [320, 568]] as const) {
      await page.setViewportSize({ width, height })
      await expect(() => expectNoSidewaysScroll(page, `the memory at ${width} px`)).toPass({ timeout: 5_000 })
      if (width < 400) expect(await tooSmall(card), `the memory at ${width} px`).toEqual([])
      await shot(page, `libraries-memory-${colorScheme}-${width}`)
    }
    await expectNoSeriousViolations(page)
  }
})

test('the checks for a program with a model of its own: the request in five ways, to copy, and the way to the guide (GRD-6)', async ({ page, org, browserName, context }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  await openPrograms(page, org)
  const card = page.locator('[data-programs-checks]')
  await expect(card.getByRole('heading', { level: 2, name: en('studio.programs.checks.title'), exact: true })).toBeVisible()
  const hands = new Hands(page, false)
  await hands.reach(card.getByRole('tab', { name: 'cURL', exact: true }))
  for (const [way, name] of [['curl', 'cURL'], ['python', 'Python'], ['typescript', 'TypeScript'], ['java', 'Java'], ['csharp', 'C#']] as const) {
    const tabOf = card.getByRole('tab', { name, exact: true })
    await expect(tabOf).toBeFocused()
    await expect(tabOf).toHaveAttribute('aria-selected', 'true')
    expect(await card.locator('[data-programs-check]').evaluate((element) => element.textContent)).toBe(guardExample(way, 'prompt'))
    await page.keyboard.press('ArrowRight')
  }
  // behind the last one the first one comes again
  await expect(card.getByRole('tab', { name: 'cURL', exact: true })).toBeFocused()
  await card.locator('[data-programs-copy="checks"]').click()
  await expect(card.getByRole('status')).toHaveText(en('studio.programs.build.wasCopied'))
  await expect(page.locator('[data-programs-libraries] [data-programs-copied]')).toHaveText('')
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(guardExample('curl', 'prompt'))
  await expect(card.locator('[data-programs-checks-guide]')).toHaveAttribute('href', GUARD_GUIDE)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const [width, height] of [[1440, 900], [390, 844], [320, 568]] as const) {
      await page.setViewportSize({ width, height })
      await expect(() => expectNoSidewaysScroll(page, `the checks at ${width} px`)).toPass({ timeout: 5_000 })
      if (width < 400) expect(await tooSmall(card), `the checks at ${width} px`).toEqual([])
    }
    await expectNoSeriousViolations(page)
  }
})

test('@speed from the press to the page', async ({ page, org }, testInfo) => {
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    await page.goto(studioPaths.home(org.slug))
    const link = page.locator('[data-studio-programs-link]')
    await link.waitFor()
    took.push(await link.evaluate((element: HTMLElement) => new Promise<number>((done) => {
      const start = performance.now()
      const look = () => (document.querySelector('[data-studio-programs][data-ready] [data-programs-text]') ? done(performance.now() - start) : requestAnimationFrame(look))
      element.click()
      look()
    })))
  }
  const p95 = percentile(took, 0.95)
  console.log(`Studio for programs: from the press to the page p95 ${p95} ms, half of them ${percentile(took, 0.5)} ms`)
  testInfo.annotations.push({ type: 'measured', description: `open p95 ${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
})

test('with the switch off neither the link nor the page shows', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  await setGaps(page.request, org, 'opn', false)
  await page.goto(studioPaths.home(org.slug))
  await expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
  await expect(page.locator('[data-studio-programs-link]')).toHaveCount(0)
  await page.goto(programsPath(org))
  await expect(page.locator('[data-studio-programs]')).toHaveCount(0)
  await expect(page.locator('[data-feature-flag="studio.gaps.opn"]')).toBeVisible()
})
