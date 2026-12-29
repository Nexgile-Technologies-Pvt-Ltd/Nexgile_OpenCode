/**
 * SPC-18: the Phase 4 acceptance journey (plan §8 Phase 4: "two people edit the same requirements document at once,
 * one approves the phase, work items are generated, one runs as a cloud task whose PR links back, and the desktop app
 * lists the same work items over MCP"), as one team does it, on the local stack in runner containers
 * (`NEXGILE_DEV_RUNNERS=provider` and `bun run runner:image`; skipped otherwise, as HND-02's journey is).
 *
 * Four people, each in a browser context of their own, in a fresh organisation (SPC-16's `specsTeam`):
 *
 * | Journey | Seeded person | Organisation role | Project role |
 * |---|---|---|---|
 * | Asha | `owner@acme.test` (the test's `page`) | owner | Owner |
 * | Ben | `editor@acme.test` | editor | Editor |
 * | Chen | `member@acme.test` | editor | Editor |
 * | Vik | `viewer@acme.test` | viewer | none (the organisation's view-only role) |
 *
 * `admin@acme.test` is not invited: a person of another organisation. Asha makes project `NEX`, connects the fake
 * GitHub's `specs-demo` copy (`fakeGithub.installApp`) and a cloud workspace on it whose model is the scripted thread
 * of `support/phase4-model.ts`; Ben and Chen are the workspace's editors. Then the fourteen steps, each a `test.step`
 * named with the issues that own it and logged with what it measured in `apps/web/e2e/reports/phase4-journey.json`
 * (`support/phase4.ts`). The concurrent actions (two typists, two approvals, two Run in cloud presses) are
 * `Promise.all` over two browser contexts. Every action goes through the web app, the API (`@nexgile/platform-client`
 * as a person) or MCP; the fake GitHub's own `/_dev/` routes stand in for what people do on GitHub (checks, the merge).
 *
 * Budgets (times `E2E_PHASE4_BUDGET_SCALE`): step 2's typing delay p95 500 ms; locks and read-only switches 2 s; the
 * cloud run's status move 10 s; the MCP change on an open list 5 s; the offline sentence after coming back 5 s.
 * After the journey, each of the four lists the project in the organisation, and the seeded "Acme Dev" counts are what
 * they were before it (read through the API).
 *
 * Staging (step 4, `E2E_STORAGE_STATE_DIR`, `support/phase4-staging.ts`): the four are the staging test people of
 * `E2E_PHASE4_PEOPLE`, signed in from their storage states, and the cloud run's model is OPS-08's fake model with
 * `phase4.json` (`E2E_PHASE4_MODEL_URL`), whose pull request body names the item's key only. "Acme Dev" is a local
 * seed, so its counts are checked on the local stack only. Local staging (`support/local-staging.ts`) runs this path
 * against the local stack with the fake GitHub; on staging itself connecting and merging needs the test GitHub App and
 * repository (issue #580 B), so the journey skips there until they exist, saying so.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { fullWorkItems, type NotificationItem, type PlatformClient, type SpecApprovals } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { loadUntilShown } from '../support/load.ts'
import { signInAs } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { startThreadsWithoutAsking } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { deleteWorkspaces, trustAndOpen } from '../support/workspace.ts'
import { approvedNotice, chooseMode, inDocumentMenu, modesOffered, pressStep, stepsOffered } from './support/document-actions.ts'
import { caretAtEndOf, collabStatus, editorContent, editorMarkdown, offlineCopySaved, openDocument, p95, selectText, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, HAS_NEW_SCREENS, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { Phase4Log, budget, withinBudget } from './support/phase4.ts'
import { PHASE4_PR_TITLE, phase4Respond } from './support/phase4-model.ts'
import { onStaging, phase4People, phase4StagingModel, prBodyLinksItem, uniqueMentionPrefix } from './support/phase4-staging.ts'
import { itemHistory, setItemField } from './support/item-screen.ts'
import { openPanel } from './support/side-panel.ts'

const STAGING = onStaging()
/** Who plays the journey: the seeded people locally, `E2E_PHASE4_PEOPLE` on staging (a bad value fails the file). */
const PEOPLE = phase4People()
const LOCAL_WEB = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(stack.web).hostname)
test.skip(!STAGING && !runnerContainers(), NEEDS_RUNNER_CONTAINERS)
// staging's own GitHub: the journey connects the fake GitHub's App and merges through its /_dev/ route, which only the
// local stack has (local staging); staging's test App and repository are issue #580 B
test.skip(STAGING && !LOCAL_WEB, 'on staging the journey needs the test GitHub App and repository (issue #580 B); local staging uses the fake GitHub (docs/specs/phase-4-acceptance.md)')
// frame-timed steps: the suite's video copies every frame (apps/web/e2e/README.md); traces stay on for failures
test.use({ video: 'off', orgOwner: PEOPLE.asha })

const BEN = PEOPLE.ben
const CHEN = PEOPLE.chen
const VIK = PEOPLE.vik
const KEY = 'NEX'
const SPEC = 'Account lockout'
const SLUG = 'account-lockout'

/** The starter requirements' criteria 1 and 2 (`buildRequirementsTemplate`), and what Asha and Ben type over them. */
const C1_OLD = 'WHEN <trigger> THEN THE <system> SHALL <response>'
const C2_OLD = 'IF <unwanted condition> THEN THE <system> SHALL <response>'
const C1_NEW = 'WHEN a person fails to sign in 5 attempts in a row THE system SHALL lock the account for 15 minutes'
const C2_NEW = 'IF the account is locked THE system SHALL show the time it unlocks'
const TASKS = ['Count failed sign-ins', 'Lock the account', 'Show the unlock time'] as const
/** Step 2 types for 20 seconds: one key every 20 s / the longer criterion. */
const TYPING_MS = 20_000
const FOLLOW_MS = 60_000
/** The MCP client's redirect: nothing listens there; Chen's page catches it (as HND-06's consent journey does). */
const MCP_REDIRECT = 'http://127.0.0.1:47232/cb'

const step = (page: Page, phase: string) => page.locator(`[data-workflow-phase="${phase}"]`)
/** The state of a work item: a list for who may change it; on the new screens, words for who may only read it. */
const ITEM_STATE = 'select[data-item-field="status"], span.item-state'
async function expectState(page: Page, state: string | RegExp, timeout = 15_000): Promise<void> {
  const shown = page.locator(ITEM_STATE).first()
  await expect(async () => {
    const now = await shown.evaluate(el => el instanceof HTMLSelectElement ? el.value : el.getAttribute('data-item-status'), null, { timeout: 2_000 })
    if (typeof state === 'string') expect(now).toBe(state)
    else expect(now).toMatch(state)
  }).toPass({ timeout, intervals: [200] })
}
const runButton = (page: Page) => page.locator('[data-run-in-cloud]')
const runDialog = (page: Page) => page.locator('dialog[data-settings-dialog="run-in-cloud"]')
const runPanel = (page: Page) => page.locator('[data-cloud-run]')

/**
 * Opens Approve on `phase` on `page` and waits until the dialog names the document's current revision (as a person reads
 * it before confirming); resolves with the dialog.
 */
async function openApprove(page: Page, team: SpecsTeam, specId: string, phase: 'requirements' | 'design' | 'tasks') {
  await pressStep(page, phase, 'approve')
  const dialog = page.locator('[data-settings-dialog="approve-phase"]')
  await expect(dialog).toBeVisible()
  const current = (await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId } })).phases.find(p => p.phase === phase)!.revision
  await expect(dialog.locator('[data-approve-revision]')).toHaveAttribute('data-approve-revision', String(current), { timeout: 10_000 })
  return dialog
}

/** The organisation's notifications of `type` for the person on `as`. */
async function notices(team: SpecsTeam, as: Page | undefined, type: string): Promise<NotificationItem[]> {
  return (await clientOf(team, as).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n: NotificationItem) => n.type === type)
}

async function displayName(team: SpecsTeam, projectId: string, userId: string): Promise<string> {
  const { items } = await clientOf(team).call('specs.members.list', { params: { orgId: team.orgId, projectId }, query: { limit: 100 } })
  const name = items.find(m => m.userId === userId)?.displayName
  if (!name) throw new Error(`no display name for ${userId}`)
  return name
}

/**
 * Selects the whole text of the editor's list item or paragraph whose text is `text` (it may span several nodes), through
 * the browser's selection, and waits until ProseMirror's selection is that text: its focus handling can put its own
 * selection back after ours (as `caretAtEndOf` notes), and keys typed then land elsewhere.
 */
async function selectBlock(page: Page, text: string): Promise<void> {
  await editorContent(page).focus()
  for (let attempt = 1; ; attempt++) {
    await selectBlockOnce(page, text)
    const selected = await page
      .waitForFunction((text) => {
        type Editor = { state: { selection: { from: number; to: number }; doc: { textBetween(from: number, to: number, separator: string): string } } }
        const editor = (document.querySelector('[data-spec-editor-content]') as (HTMLElement & { editor?: Editor }) | null)?.editor
        if (!editor) return false
        const { from, to } = editor.state.selection
        return editor.state.doc.textBetween(from, to, '\n') === text
      }, text, { polling: 'raf', timeout: 3_000 })
      .then(() => true, () => false)
    if (selected) return
    if (attempt === 3) throw new Error(`the editor's selection did not stay on "${text}"`)
  }
}

async function selectBlockOnce(page: Page, text: string): Promise<void> {
  const found = await page.evaluate((text) => {
    const root = document.querySelector('[data-spec-editor-content]')!
    // the document's own text: not what the editor draws in it (TST-1.3's "No test" after a criterion, a caret's name)
    const textNodes = (el: Element): Node[] => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.parentElement?.closest('[contenteditable="false"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) })
      const out: Node[] = []
      for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n)
      return out
    }
    const block = [...root.querySelectorAll('li, p')].find(b => b.querySelector('li, p') === null && textNodes(b).map(n => n.nodeValue ?? '').join('').trim() === text)
    if (!block) return false
    const nodes = textNodes(block)
    if (nodes.length === 0) return false
    const range = document.createRange()
    range.setStart(nodes[0]!, 0)
    range.setEnd(nodes.at(-1)!, nodes.at(-1)!.textContent?.length ?? 0)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    return true
  }, text)
  if (!found) throw new Error(`the editor has no block "${text}"`)
}

/** On the typist's page: the time of each key typed into the editor (`beforeinput`), from now on. */
async function recordTyping(page: Page): Promise<void> {
  await page.evaluate(() => {
    const typed: number[] = []
    ;(window as unknown as { __p4typed: number[] }).__p4typed = typed
    document.querySelector('[data-spec-editor-content]')!.addEventListener('beforeinput', (e) => {
      if ((e as InputEvent).inputType === 'insertText') typed.push(Date.now())
    })
  })
}

/**
 * On the other person's page: when each prefix of `target` first showed as a whole list item (the caret labels left
 * out), from now on. A list item still holding the starter criterion is no prefix of the new one.
 */
async function recordSeen(page: Page, target: string): Promise<void> {
  await page.evaluate((target) => {
    const root = document.querySelector('[data-spec-editor-content]')!
    const seen: Record<number, number> = {}
    ;(window as unknown as { __p4seen: Record<number, number> }).__p4seen = seen
    const textOf = (el: Element) => {
      // without a caret's name and what else the editor draws in the text (TST-1.3's "No test" after a criterion)
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.parentElement?.closest('.collaboration-carets__caret, [contenteditable="false"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) })
      let text = ''
      while (walker.nextNode()) text += walker.currentNode.nodeValue ?? ''
      return text
    }
    new MutationObserver(() => {
      const now = Date.now()
      for (const li of root.querySelectorAll('li')) {
        const text = textOf(li)
        if (text.length > 0 && target.startsWith(text)) seen[text.length] ??= now
      }
    }).observe(root, { subtree: true, childList: true, characterData: true })
  }, target)
}

/** Each typed key's delay until the other page showed it: a key shown with later ones counts from when they showed. */
async function delays(typist: Page, other: Page, length: number): Promise<number[]> {
  const typed = await typist.evaluate(() => (window as unknown as { __p4typed: number[] }).__p4typed)
  const seen = await other.evaluate(() => (window as unknown as { __p4seen: Record<number, number> }).__p4seen)
  expect(typed.length, 'keys typed').toBe(length)
  const out: number[] = []
  for (let i = 0; i < length; i++) {
    let at = Number.POSITIVE_INFINITY
    for (let k = i + 1; k <= length; k++) if (seen[k] !== undefined) at = Math.min(at, seen[k]!)
    expect(Number.isFinite(at), `key ${i + 1} of ${length} showed on the other page`).toBe(true)
    out.push(Math.max(0, at - typed[i]!))
  }
  return out
}

/** What "Acme Dev" holds, read through the API as its owner: members, projects, and each project's specs and items. */
async function acmeCounts(client: PlatformClient): Promise<Record<string, number>> {
  const { items: orgs } = await client.call('orgs.list', {})
  const acme = orgs.find(o => o.slug === 'acme-dev')
  if (!acme) throw new Error('the seeded organisation acme-dev is not listed for owner@acme.test')
  const counts: Record<string, number> = {}
  counts.members = (await client.call('orgs.members.list', { params: { orgId: acme.id }, query: { limit: 100 } })).items.length
  const projects = (await client.call('specs.projects.list', { params: { orgId: acme.id }, query: { limit: 100 } })).items
  counts.projects = projects.length
  for (const p of projects) {
    counts[`${p.key}.specs`] = (await client.call('specs.specs.list', { params: { orgId: acme.id, projectId: p.id }, query: { limit: 100 } })).items.length
    counts[`${p.key}.items`] = fullWorkItems((await client.call('specs.workItems.list', { params: { orgId: acme.id, projectId: p.id }, query: { limit: 100 } })).items).length
  }
  return counts
}

/** An in-memory OAuthClientProvider of the SDK; `redirectToAuthorization` keeps the URL for the browser step. */
function mcpProvider(clientName: string) {
  const kept: { info?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier: string; authorizeUrl?: URL } = { verifier: '' }
  const provider: OAuthClientProvider = {
    get redirectUrl() {
      return MCP_REDIRECT
    },
    get clientMetadata() {
      return { client_name: clientName, redirect_uris: [MCP_REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }
    },
    state: () => randomBytes(12).toString('base64url'),
    clientInformation: () => kept.info,
    saveClientInformation: (info) => void (kept.info = info),
    tokens: () => kept.tokens,
    saveTokens: (t) => void (kept.tokens = t),
    redirectToAuthorization: (url) => void (kept.authorizeUrl = url),
    saveCodeVerifier: (v) => void (kept.verifier = v),
    codeVerifier: () => kept.verifier,
  }
  return { provider, kept }
}

test.describe.serial('Phase 4 acceptance @phase4', () => {
  test('a team of four from first edit to merged pull request, with MCP, export, access, history, offline and axe (SPC-18)', async ({ page, browser, specsTeam, fakeGithub, specsPrs, scriptedModel, consoleGuard, requestGuard }, testInfo) => {
    test.setTimeout(900_000)
    const log = new Phase4Log()
    const startedAt = Date.now()
    const asha = page
    // "Acme Dev" is the local stack's seed: on staging there is none to compare
    const acmeBefore = STAGING ? null : await acmeCounts(platformClient(asha.request))

    const team = await specsTeam(browser, [
      { email: BEN, orgRole: 'editor' },
      { email: CHEN, orgRole: 'editor' },
      { email: VIK, orgRole: 'viewer' },
    ])
    const ben = team.people[BEN]!
    const chen = team.people[CHEN]!
    const vik = team.people[VIK]!
    const model = STAGING ? phase4StagingModel() : await scriptedModel(phase4Respond(randomBytes(3).toString('hex')), { reply: 'OK.' })
    let target!: EditorSpec
    let repo!: { id: string; fullName: string }
    let workspaceId = ''
    let projectId = ''
    let names: { asha: string; ben: string; chen: string } = { asha: '', ben: '', chen: '' }
    let benMention = ''
    let prNumber = 0

    try {
      await log.step(1, 'Asha creates the feature spec, adds Ben and Chen as Editors; Vik keeps the view-only role', ['SPC-16', 'SPC-01'], async () => {
        const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
        repo = installed.repositories[0]!
        const project = await createProject(team, { name: 'Accounts', key: KEY, visibility: 'organisation' })
        projectId = project.id
        await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId }, body: { gitRepositoryId: repo.id } })
        await addProjectMember(team, projectId, BEN, 'editor')
        await addProjectMember(team, projectId, CHEN, 'editor')
        const spec = await createSpec(team, projectId, { name: SPEC, type: 'feature' })
        expect(spec.slug).toBe(SLUG)
        target = { project, spec, documents: Object.fromEntries(spec.documents.map(d => [d.kind, d.id])) }
        names = {
          asha: await displayName(team, projectId, team.owner.userId),
          ben: await displayName(team, projectId, ben.userId),
          chen: await displayName(team, projectId, chen.userId),
        }
        // what Chen types after @ in step 3 so the list offers Ben first, among everyone it may offer
        const { items: members } = await clientOf(team).call('specs.members.list', { params: { orgId: team.orgId, projectId }, query: { limit: 100 } })
        const { items: orgMembers } = await clientOf(team).call('orgs.members.list', { params: { orgId: team.orgId }, query: { limit: 100 } })
        const others = [...members, ...orgMembers].filter(m => m.userId !== ben.userId).map(m => ('displayName' in m ? m.displayName : null) ?? '').filter(Boolean)
        benMention = uniqueMentionPrefix(names.ben, others)
        // the cloud workspace on the same repository, with the scripted model; Ben and Chen may run in it
        const { workspace } = await clientOf(team).call('workspaces.create', { params: { orgId: team.orgId }, body: { name: 'accounts', repositoryIds: [repo.id] } })
        workspaceId = workspace.id
        for (const person of [ben, chen]) await clientOf(team).call('workspaces.access.set', { params: { orgId: team.orgId, workspaceId, userId: person.userId }, body: { role: 'editor' } })
        // the workspace's containers start before the page loads: Docker adding their network interfaces while the
        // page loads its modules fails those loads in Chromium (net::ERR_NETWORK_CHANGED). A network can still come
        // just after `running` (Cloud CI on 3fa8277c3: five modules cut 200 ms after it, the app never started), so
        // the page opens as createReadyWorkspace opens it, loading again when a load was cut short
        await expect.poll(async () => (await clientOf(team).call('workspaces.get', { params: { orgId: team.orgId, workspaceId } })).workspace.state, { timeout: 180_000, intervals: [1_000] }).toBe('running')
        const opened = asha.locator('[data-startup], [data-workspace-app]').filter({ visible: true }).first()
        await loadUntilShown(asha, () => asha.goto(`/o/${team.orgSlug}/agents/w/${workspaceId}`), opened, { guard: consoleGuard, timeout: 60_000 })
        const route = await trustAndOpen(asha, model, { guard: consoleGuard })
        await startThreadsWithoutAsking(asha, route)
        // Vik reads the project through the organisation's view-only role
        const listed = await clientOf(team, vik).call('specs.projects.list', { params: { orgId: team.orgId }, query: { limit: 100 } })
        expect(listed.items.map(p => p.key)).toEqual([KEY])
        log.value('documents', spec.documents.length)
        log.value('where', STAGING ? `staging path: people of E2E_PHASE4_PEOPLE from their storage states, model ${model.model}` : 'local stack')
      })

      await log.step(2, 'Asha and Ben type in the requirements at once for 20 s; each sees the other; both pages and the stored Markdown agree', ['SPC-02', 'SPC-03', 'SPC-15'], async () => {
        await openDocument(asha, team, target, 'requirements')
        await openDocument(ben.page, team, target, 'requirements')
        for (const p of [asha, ben.page]) {
          await expect(p.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
          await expect(p.locator('[data-presence]')).toHaveAttribute('data-presence', '2')
        }
        await recordTyping(asha)
        await recordTyping(ben.page)
        await recordSeen(ben.page, C1_NEW)
        await recordSeen(asha, C2_NEW)
        await selectBlock(asha, C1_OLD)
        await selectBlock(ben.page, C2_OLD)
        const delay = Math.floor(TYPING_MS / Math.max(C1_NEW.length, C2_NEW.length))
        const typingStarted = Date.now()
        await Promise.all([asha.keyboard.type(C1_NEW, { delay }), ben.page.keyboard.type(C2_NEW, { delay })])
        log.value('typingSeconds', (Date.now() - typingStarted) / 1000)
        // the last keys are seen, then each key's delay
        await expect.poll(() => ben.page.evaluate((n) => n in (window as unknown as { __p4seen: object }).__p4seen, C1_NEW.length), { timeout: 10_000 }).toBe(true)
        await expect.poll(() => asha.evaluate((n) => n in (window as unknown as { __p4seen: object }).__p4seen, C2_NEW.length), { timeout: 10_000 }).toBe(true)
        const ashaToBen = await delays(asha, ben.page, C1_NEW.length)
        const benToAsha = await delays(ben.page, asha, C2_NEW.length)
        log.value('keys', ashaToBen.length + benToAsha.length)
        log.value('ashaToBenP95Ms', p95(ashaToBen))
        log.value('benToAshaP95Ms', p95(benToAsha))
        log.value('maxMs', Math.max(...ashaToBen, ...benToAsha))
        withinBudget(log, 'typingP95Ms', p95([...ashaToBen, ...benToAsha]), budget(500))

        // each sees the other's caret with their name
        for (const [p, other, name] of [[asha, ben.userId, names.ben], [ben.page, team.owner.userId, names.asha]] as const) {
          const caret = editorContent(p).locator(`.collaboration-carets__caret[data-caret-user="${other}"]`)
          await expect(caret).toBeVisible()
          await expect(caret.locator('.collaboration-carets__label')).toHaveText(name)
        }
        // both pages and the stored Markdown: the same text with both changes
        const stored = await untilStored(team, target.documents.requirements!, md => md.includes(`1. ${C1_NEW}\n`) && md.includes(`2. ${C2_NEW}\n`), 'both criteria typed')
        await expect.poll(() => editorMarkdown(asha, 'requirements')).toBe(stored)
        await expect.poll(() => editorMarkdown(ben.page, 'requirements')).toBe(stored)
      })

      let threadId = ''
      await log.step(3, 'Chen suggests "3 attempts"; Ben accepts it while Chen comments mentioning Ben; Ben replies; Chen resolves', ['SPC-04', 'SPC-05', 'PLT-12'], async () => {
        const documentId = target.documents.requirements!
        await openDocument(chen.page, team, target, 'requirements')
        await chen.page.keyboard.press('Control+Alt+KeyS')
        await expect(chen.page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
        await selectText(chen.page, '5 attempts')
        await chen.page.keyboard.type('3 attempts')
        const pending = async () => (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
        await expect.poll(async () => (await pending()).map(s => s.authorUserId), { timeout: 15_000 }).toEqual([chen.userId])

        const benAccepts = async () => {
          await openPanel(ben.page, 'suggestions')
          const panel = ben.page.locator('[data-suggestions-panel]')
          const items = panel.locator('[data-suggestions-pending] > li')
          await expect(items).toHaveCount(1, { timeout: 15_000 })
          await expect(items.first().locator('[data-suggestion-author]')).toHaveText(names.chen)
          await items.first().locator('[data-suggestion-accept]').click()
          await expect(items).toHaveCount(0, { timeout: 10_000 })
        }
        const chenComments = async () => {
          await selectText(chen.page, 'show the time it unlocks')
          await chen.page.keyboard.press('Control+Alt+KeyM')
          const form = chen.page.locator('[data-new-comment]')
          await expect(form).toBeVisible()
          const input = form.locator('[data-comment-input]')
          await expect(input).toBeFocused()
          await input.pressSequentially(`In which time zone, @${benMention}`)
          await expect(chen.page.locator(`[data-mention-option="${ben.userId}"]`)).toBeVisible()
          await expect(chen.page.locator(`[data-mention-option="${ben.userId}"]`)).toHaveAttribute('aria-selected', 'true')
          await input.press('Enter')
          await input.pressSequentially('?')
          await form.locator('[data-comment-send]').click()
          await expect(form).toBeHidden({ timeout: 10_000 })
        }
        await Promise.all([benAccepts(), chenComments()])
        await untilStored(team, documentId, md => md.includes('fails to sign in 3 attempts in a row'), 'the accepted suggestion')

        const threads = (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items
        expect(threads).toHaveLength(1)
        threadId = threads[0]!.id
        expect(threads[0]!.comments[0]!.mentions).toEqual([ben.userId])
        // Ben: one mention
        await expect.poll(async () => (await notices(team, ben.page, 'specs.comment.mentioned')).length, { timeout: 15_000 }).toBe(1)
        await holds(async () => (await notices(team, ben.page, 'specs.comment.mentioned')).length, 1, 1_000, 'one mention notification')

        // Ben replies on the thread
        await openPanel(ben.page, 'comments')
        await ben.page.locator(`[data-comment-thread-item="${threadId}"] button`).click()
        const benView = ben.page.locator(`[data-comment-thread-view="${threadId}"]`)
        await expect(benView).toBeVisible()
        const reply = benView.locator('[data-comment-input]').last()
        await reply.click()
        await reply.pressSequentially('The person\'s own time zone.')
        await reply.press('Control+Enter')
        await expect(benView.locator('[data-comment-id]')).toHaveCount(2)

        // Chen resolves it
        await openPanel(chen.page, 'comments')
        await chen.page.locator(`[data-comment-thread-item="${threadId}"] button`).click()
        const chenView = chen.page.locator(`[data-comment-thread-view="${threadId}"]`)
        await expect(chenView.locator('[data-comment-id]')).toHaveCount(2, { timeout: 10_000 })
        await chenView.locator('[data-comment-resolve]').click()
        await expect(chenView).toHaveAttribute('data-comment-status', 'resolved')
        const after = (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items
        expect(after.map(t => [t.status, t.comments.length])).toEqual([['resolved', 2]])
        log.value('mentions', 1)
      })

      await log.step(4, 'Two approvals needed, Ben added as approver; Asha and Ben approve at once: approved once, locked within 2 s, Chen read-only', ['SPC-07'], async () => {
        const approvals = async (): Promise<SpecApprovals> => clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: target.spec.id } })
        // the policy: two approvals, Ben among the approvers
        await (await inDocumentMenu(asha, '[data-approval-policy-open]')).click()
        const settings = asha.locator('[data-settings-dialog="approval-policy"]')
        await expect(settings).toBeVisible()
        await settings.locator(`[data-policy-person="${ben.userId}"]`).check()
        await settings.locator('[data-policy-required]').fill('2')
        await settings.locator('[data-approval-policy-save]').click()
        await expect(settings).toBeHidden()
        await expect.poll(async () => (await approvals()).policy.required).toBe(2)
        await expect.poll(() => stepsOffered(ben.page, 'requirements'), { timeout: 10_000 }).toContain('approve')

        // both open the Approve dialog, then confirm at the same moment
        for (const p of [asha, ben.page]) await openApprove(p, team, target.spec.id, 'requirements')
        const pressed = Date.now()
        await Promise.all([asha, ben.page].map(p => p.locator('[data-settings-dialog="approve-phase"] [data-approve-confirm]').click()))
        await expect(approvedNotice(chen.page)).toBeVisible({ timeout: 15_000 })
        withinBudget(log, 'lockMs', Date.now() - pressed, budget(2_000))
        await expect(collabStatus(chen.page)).toHaveAttribute('data-collab-status', 'read-only', { timeout: 15_000 })
        withinBudget(log, 'readOnlyMs', Date.now() - pressed, budget(2_000))
        expect(await modesOffered(chen.page)).not.toContain('editing')

        // approved once, with both approvals: each approval keeps the text it approved as an approval version (SPC-07)
        const view = await approvals()
        const requirements = view.phases.find(p => p.phase === 'requirements')!
        expect(requirements.state).toBe('approved')
        expect(requirements.approvals.map(a => a.userId).sort()).toEqual([team.owner.userId, ben.userId].sort())
        const activity = (await clientOf(team).call('specs.activity.list', { params: { orgId: team.orgId, projectId }, query: { limit: 100 } })).items
        expect(activity.filter(e => e.verb === 'specs.phase.approved' && e.data.phase === 'requirements')).toHaveLength(1)
        const versions = (await clientOf(team).call('specs.versions.list', { params: { orgId: team.orgId, documentId: target.documents.requirements! }, query: { limit: 100 } })).items
        expect(versions.filter(v => v.kind === 'approval').map(v => v.createdBy).sort()).toEqual([team.owner.userId, ben.userId].sort())
        log.value('approvals', requirements.approvals.length)
      })

      await log.step(5, 'Design approved by Asha alone; she types three tasks and approves them: NEX-1 to NEX-3; NEX-1 to Ben, NEX-2 to Chen', ['SPC-07', 'SPC-03', 'SPC-10', 'PLT-12'], async () => {
        await openDocument(asha, team, target, 'design')
        await (await inDocumentMenu(asha, '[data-approval-policy-open]')).click()
        const settings = asha.locator('[data-settings-dialog="approval-policy"]')
        await settings.locator('[data-policy-required]').fill('1')
        await settings.locator('[data-approval-policy-save]').click()
        await expect(settings).toBeHidden()
        await (await openApprove(asha, team, target.spec.id, 'design')).locator('[data-approve-confirm]').click()
        await expect(step(asha, 'design')).toHaveAttribute('data-state', 'approved', { timeout: 10_000 })

        // the starter tasks.md has no task: Asha types three, starting with "- [ ] "
        await openDocument(asha, team, target, 'tasks')
        await caretAtEndOf(asha, `Implementation Plan: ${SPEC}`)
        await asha.keyboard.press('Enter')
        await asha.keyboard.type(`- [ ] ${TASKS[0]}`)
        for (const title of TASKS.slice(1)) {
          await asha.keyboard.press('Enter')
          await asha.keyboard.type(title)
        }
        const plan = TASKS.map((title, i) => `- [ ] ${i + 1}. ${title}`).join('\n')
        await untilStored(team, target.documents.tasks!, md => md.includes(plan), 'the three tasks')
        await (await openApprove(asha, team, target.spec.id, 'tasks')).locator('[data-approve-confirm]').click()
        await expect(step(asha, 'tasks')).toHaveAttribute('data-state', 'approved', { timeout: 10_000 })
        const listed = async () => fullWorkItems((await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId }, query: { limit: 100 } })).items)
        await expect.poll(async () => (await listed()).map(i => [i.key, i.title]).sort(), { timeout: 30_000 }).toEqual([['NEX-1', TASKS[0]], ['NEX-2', TASKS[1]], ['NEX-3', TASKS[2]]])

        // assignments from the item pages; each assignee is told once
        for (const [key, person] of [['NEX-1', ben], ['NEX-2', chen]] as const) {
          await asha.goto(specsPaths.item(team.orgSlug, KEY, key))
          await expect(asha.locator('[data-work-item]')).toHaveAttribute('data-work-item', key)
          await setItemField(asha, 'assignee', person.userId)
          await expect.poll(async () => (await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })).assigneeId).toBe(person.userId)
          if (!HAS_NEW_SCREENS) continue
          // the new screens offer to build an item once somebody has said what has to be done
          await expect(runButton(asha)).toHaveCount(0)
          await asha.locator('[data-item-say="purpose"]').click()
          const purpose = asha.locator('[data-item-section="purpose"]')
          await expect(purpose.locator('textarea')).toBeFocused()
          await asha.keyboard.type(`${TASKS[key === 'NEX-1' ? 0 : 1]}, so that nobody guesses a password.`)
          await purpose.getByRole('button', { name: en('specs.workItems.page.save') }).click()
          await expect(runButton(asha)).toBeVisible()
        }
        for (const person of [ben, chen]) {
          await expect.poll(async () => (await notices(team, person.page, 'specs.work_item.assigned')).length, { timeout: 15_000 }).toBe(1)
          await holds(async () => (await notices(team, person.page, 'specs.work_item.assigned')).length, 1, 1_000, `one assignment notification for ${person.email}`)
        }
        log.value('items', 3)
      })

      await log.step(6, 'Ben and Chen press Run in cloud on NEX-1 at the same moment: one run starts, Chen is refused naming Ben', ['HND-02', 'SPC-10'], async () => {
        // Asha and Vik have the item open before the run starts too: step 7 measures how long the change takes to all four
        // pages, and the run can move the item before three pages in a row are loaded
        for (const p of [asha, vik.page]) {
          await p.goto(specsPaths.item(team.orgSlug, KEY, 'NEX-1'))
          await expectState(p, 'ready')
        }
        for (const p of [ben.page, chen.page]) {
          await p.goto(specsPaths.item(team.orgSlug, KEY, 'NEX-1'))
          await expectState(p, 'ready')
          await runButton(p).click()
          await expect(runDialog(p)).toBeVisible()
          await expect(runDialog(p).locator('[data-run-field="workspace"]')).toHaveValue(workspaceId, { timeout: 30_000 })
        }
        // the refused start is logged by Chen's browser as a failed request
        chen.consoleGuard.allow(/\/work-items\/NEX-1\/cloud-runs$|409/)
        await Promise.all([ben.page, chen.page].map(p => runDialog(p).locator('[data-run-start]').click()))
        await expect(runDialog(ben.page)).toBeHidden({ timeout: 30_000 })
        const refusal = runDialog(chen.page).locator('[data-run-problem], [data-run-active]')
        await expect(refusal).toBeVisible({ timeout: 30_000 })
        const refusedWith = (await refusal.first().getAttribute('data-run-problem')) ?? 'run_active'
        if (refusedWith.endsWith('assignedToOther')) await expect(refusal.first()).toContainText(names.ben)
        log.value('chenRefusedWith', refusedWith)
        await chen.page.keyboard.press('Escape')
        await expect(runDialog(chen.page)).toBeHidden()
        const runs = await clientOf(team).call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: 'NEX-1' }, query: { limit: 20 } })
        expect(runs.runs).toHaveLength(1)
        expect(runs.runs[0]!.requestedBy).toBe(ben.userId)
      })

      await log.step(7, 'The thread starts: NEX-1 In progress for all four within 10 s; its pull request "NEX-1: …" links back; In review with its checks', ['HND-02', 'SPC-12'], async () => {
        // when each of the four open pages shows the item moved on (checked every 100 ms), against when the run moved it
        const seenAt: number[] = []
        await Promise.all([asha, ben.page, chen.page, vik.page].map(async (p) => {
          await p.waitForFunction((state) => {
            const status = document.querySelector<HTMLElement>(state)
            return !!status && (status instanceof HTMLSelectElement ? status.value : status.dataset.itemStatus) !== 'ready'
          }, ITEM_STATE, { polling: 100, timeout: 300_000 })
          seenAt.push(Date.now())
        }))
        const started = (await clientOf(team).call('specs.workItems.events', { params: { orgId: team.orgId, key: 'NEX-1' }, query: { limit: 100 } })).items
          .find(e => e.field === 'status' && e.new === 'in_progress')
        expect(started, 'the run moved NEX-1 to In progress').toMatchObject({ source: 'agent' })
        withinBudget(log, 'inProgressMs', Math.max(...seenAt) - Date.parse(started!.at), budget(10_000))
        for (const p of [asha, ben.page, chen.page, vik.page]) await expectState(p, /^(in_progress|in_review)$/)
        await expect(runPanel(ben.page)).toHaveAttribute('data-run-status', /^(running|needs_you|finished)$/, { timeout: FOLLOW_MS })

        await expect.poll(async () => (await fakeGithub.pullRequests(repo.fullName)).filter(pr => pr.title.startsWith('NEX-1:')).length, { timeout: 300_000, intervals: [3_000] }).toBe(1)
        const [pr] = (await fakeGithub.pullRequests(repo.fullName)).filter(p => p.title.startsWith('NEX-1:')) as Array<{ number: number; title: string; body?: string }>
        prNumber = pr!.number
        expect(pr!.title).toBe(PHASE4_PR_TITLE)
        expect(prBodyLinksItem(pr!.body ?? '', 'NEX-1', STAGING), `the pull request's body links NEX-1: ${JSON.stringify((pr!.body ?? '').slice(0, 200))}`).toBe(true)
        await specsPrs.setChecks(repo.fullName, prNumber, 'success')
        for (const p of [asha, ben.page, chen.page, vik.page]) await expectState(p, 'in_review', FOLLOW_MS)
        await expect(asha.locator(`[data-pr="${repo.fullName}#${prNumber}"] [data-pr-checks="passing"]`)).toBeVisible({ timeout: FOLLOW_MS })
        await expect(runPanel(ben.page)).toHaveAttribute('data-run-status', 'finished', { timeout: FOLLOW_MS })
        log.value('pullRequest', prNumber)
      })

      await log.step(8, 'An MCP client signed in as Chen lists NEX-2 only and starts it; Asha\'s open list shows it within 5 s', ['HND-01', 'HND-06', 'SPC-10'], async () => {
        await asha.goto(`${specsPaths.project(team.orgSlug, KEY)}/items`)
        const row = asha.locator('[data-work-item-row="NEX-2"]')
        await expect(row).toHaveAttribute('data-status', 'ready', { timeout: 30_000 })

        const mcpUrl = new URL('/mcp', stack.web)
        const clientName = `Phase 4 desktop stand-in ${randomBytes(3).toString('hex')}`
        const { provider, kept } = mcpProvider(clientName)
        expect(await auth(provider, { serverUrl: mcpUrl })).toBe('REDIRECT')
        // the consent, in Chen's browser
        const redirectOrigin = new URL(MCP_REDIRECT).origin
        await chen.page.route(`${redirectOrigin}/**`, route => route.fulfill({ status: 200, contentType: 'text/plain', body: 'The client got the answer.' }))
        await chen.page.goto(kept.authorizeUrl!.href)
        await expect(chen.page.locator('[data-oauth-email]')).toHaveText(en('web.oauth.consent.signedInAs', { email: CHEN }))
        await chen.page.locator('[data-oauth-allow]').click()
        await chen.page.waitForURL(url => url.href.startsWith(MCP_REDIRECT))
        const code = new URL(chen.page.url()).searchParams.get('code')
        expect(code).toMatch(/^ngac_/)
        expect(await auth(provider, { serverUrl: mcpUrl, authorizationCode: code! })).toBe('AUTHORIZED')

        const client = new Client({ name: clientName, version: '1.0.0' })
        await client.connect(new StreamableHTTPClientTransport(mcpUrl, { authProvider: provider }))
        try {
          const listed = (await client.callTool({ name: 'list_work_items', arguments: { organisation: team.orgSlug } })) as { isError?: boolean; structuredContent?: { items: Array<{ key: string }> } }
          expect(listed.isError).toBeFalsy()
          expect(listed.structuredContent!.items.map(i => i.key)).toEqual(['NEX-2'])
          const sent = Date.now()
          const started = (await client.callTool({ name: 'update_work_item_status', arguments: { item: 'NEX-2', status: 'in_progress', organisation: team.orgSlug } })) as { isError?: boolean }
          expect(started.isError).toBeFalsy()
          await expect(row).toHaveAttribute('data-status', 'in_progress', { timeout: 30_000 })
          withinBudget(log, 'mcpToListMs', Date.now() - sent, budget(5_000))
        } finally {
          await client.close()
        }
        const events = await clientOf(team).call('specs.workItems.events', { params: { orgId: team.orgId, key: 'NEX-2' }, query: { limit: 100 } })
        expect(events.items.find(e => e.field === 'status' && e.new === 'in_progress')).toMatchObject({ source: 'mcp', actorUserId: chen.userId })
      })

      await log.step(9, 'The pull request is merged on GitHub: NEX-1 Done; its history names the person, the cloud run and GitHub', ['SPC-12'], async () => {
        await asha.goto(specsPaths.item(team.orgSlug, KEY, 'NEX-1'))
        await specsPrs.mergePullRequest(repo.fullName, prNumber)
        await expectState(asha, 'done', FOLLOW_MS)
        const events = await clientOf(team).call('specs.workItems.events', { params: { orgId: team.orgId, key: 'NEX-1' }, query: { limit: 100 } })
        const sources = new Set(events.items.map(e => e.source))
        expect([...sources].filter(s => ['person', 'agent', 'github'].includes(s)).sort()).toEqual(['agent', 'github', 'person'])
        expect(events.items.find(e => e.field === 'status' && e.new === 'done')).toMatchObject({ source: 'github', sourceRef: `${repo.fullName}#${prNumber}` })
        await asha.reload()
        const history = await itemHistory(asha)
        for (const source of ['person', 'agent', 'github']) await expect(history.locator(`[data-item-event-source="${source}"]`).first()).toBeVisible({ timeout: FOLLOW_MS })
      })

      await log.step(10, 'Asha exports the spec: one new branch and pull request whose files are the stored Markdown', ['SPC-13'], async () => {
        const branchesBefore = await fakeGithub.branches(repo.fullName)
        await openDocument(asha, team, target, 'requirements')
        const repoRow = asha.locator(`[data-repo-row="${repo.fullName}"]`)
        await (await inDocumentMenu(asha, `[data-repo-export="${repo.fullName}"]`)).click()
        const exporting = asha.locator('[data-settings-dialog="spec-export"]')
        await expect(exporting).toBeVisible()
        await exporting.locator('[data-export-start]').click()
        const done = exporting.locator('[data-export-done]')
        await expect(done).toBeVisible({ timeout: 60_000 })
        const number = Number(await done.getAttribute('data-export-done'))
        await exporting.locator('[data-export-close]').click()
        const pulls = await fakeGithub.pullRequests(repo.fullName)
        const exported = pulls.find(p => p.number === number)!
        expect(exported.state).toBe('open')
        const branchesAfter = await fakeGithub.branches(repo.fullName)
        expect(branchesAfter.filter(b => !branchesBefore.includes(b))).toEqual([exported.head.ref])
        for (const kind of ['requirements', 'design', 'tasks'] as const) {
          const file = await fakeGithub.readFile(repo.fullName, `.nexgile/specs/${SLUG}/${kind}.md`, exported.head.ref)
          expect(file, `${kind}.md on ${exported.head.ref}`).toBe(await storedMarkdown(team, target.documents[kind]!))
        }
        log.value('exportPullRequest', number)
      })

      await log.step(11, 'Vik opens every document, thread and item and is refused edit, suggest, comment and approve; an outsider gets 404', ['SPC-01'], async () => {
        for (const kind of ['requirements', 'design', 'tasks'] as const) {
          await openDocument(vik.page, team, target, kind)
          expect(await modesOffered(vik.page)).not.toContain('editing')
          expect(await modesOffered(vik.page)).not.toContain('suggesting')
        }
        await openDocument(vik.page, team, target, 'requirements')
        await openPanel(vik.page, 'comments')
        await vik.page.locator('[data-comments-filter="resolved"]').click()
        await vik.page.locator(`[data-comment-thread-item="${threadId}"] button`).click()
        const view = vik.page.locator(`[data-comment-thread-view="${threadId}"]`)
        await expect(view.locator('[data-comment-id]')).toHaveCount(2)
        await expect(view.locator('[data-comment-input]')).toHaveCount(0)
        await vik.page.goto(specsPaths.item(team.orgSlug, KEY, 'NEX-1'))
        await expectState(vik.page, 'done')
        await expect(vik.page.locator(ITEM_STATE).and(vik.page.locator('select:enabled'))).toHaveCount(0)

        const asVik = clientOf(team, vik)
        const documentId = target.documents.requirements!
        const design = (await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: target.spec.id } })).phases.find(p => p.phase === 'design')!
        const refused = {
          edit: () => asVik.call('specs.workItems.update', { params: { orgId: team.orgId, key: 'NEX-3' }, body: { version: 1, title: 'Renamed' } }),
          suggest: () => asVik.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact: '15 minutes' } }, text: '30 minutes' } }),
          comment: () => asVik.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'document' }, body: 'A viewer comment.' } }),
          approve: () => asVik.call('specs.phases.approve', { params: { orgId: team.orgId, specId: target.spec.id, phase: 'design' }, body: { revision: design.revision ?? 1 } }),
        }
        vik.consoleGuard.allow(/403/)
        // one after the other: a refusal is awaited as it is made
        for (const [action, call] of Object.entries(refused)) {
          await expect(call(), `Vik's ${action}`).rejects.toMatchObject({ status: 403 })
        }

        // a person who is not a member of this organisation (admin@acme.test locally; on staging the optional
        // E2E_PHASE4_PEOPLE.outsider, without which the check runs on the local stack only)
        const outsiderEmail = PEOPLE.outsider
        if (outsiderEmail) {
          const outsiderContext = await browser.newContext()
          try {
            const outsider = await outsiderContext.newPage()
            await signInAs(outsider, outsiderEmail)
            const answer = await outsider.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${projectId}`, { failOnStatusCode: false })
            expect(answer.status()).toBe(404)
            await outsider.goto(specsPaths.project(team.orgSlug, KEY))
            await expect(outsider.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible({ timeout: 15_000 })
          } finally {
            await outsiderContext.close()
          }
        }
        log.value('outsider', outsiderEmail ? 404 : 'not given')
        log.value('refused', Object.keys(refused).length)
      })

      await log.step(12, 'The requirements history lists Asha, Ben and Chen as authors and the approval versions', ['SPC-06'], async () => {
        const documentId = target.documents.requirements!
        const list = async () => (await clientOf(team).call('specs.versions.list', { params: { orgId: team.orgId, documentId }, query: { limit: 100 } })).items
        const authors = (versions: Awaited<ReturnType<typeof list>>) => new Set(versions.flatMap(v => v.authors.map(a => a.id)))
        await expect.poll(async () => {
          const seen = authors(await list())
          return [team.owner.userId, ben.userId, chen.userId].every(id => seen.has(id))
        }, { timeout: 30_000 }).toBe(true)
        const versions = await list()
        // one approval version per approval of step 4
        expect(versions.filter(v => v.kind === 'approval')).toHaveLength(2)
        await openDocument(asha, team, target, 'requirements')
        await openPanel(asha, 'history')
        await expect(asha.locator('[data-version-kind="approval"]')).toHaveCount(2, { timeout: 15_000 })
        const shown = await asha.locator('[data-version-authors]').evaluateAll(els => els.map(e => e.getAttribute('title') ?? '').join(', '))
        for (const name of [names.asha, names.ben, names.chen]) expect(shown).toContain(name)
        log.value('versions', versions.length)
      })

      await log.step(13, 'Design reopened; Chen types offline, reloads while she cannot connect, comes back: Asha sees the sentence once within 5 s', ['SPC-02', 'SPC-03', 'SPC-07'], async () => {
        const designId = target.documents.design!
        const sentence = `Locked accounts unlock by themselves ${randomBytes(3).toString('hex')}.`
        await openDocument(asha, team, target, 'design')
        await openDocument(chen.page, team, target, 'design')
        expect(await modesOffered(chen.page)).not.toContain('editing')
        await pressStep(asha, 'design', 'reopen')
        const reopen = asha.locator('[data-settings-dialog="reopen-phase"]')
        await reopen.locator('[data-reopen-reason]').fill('The unlock rule belongs in the design.')
        const reopened = Date.now()
        await reopen.locator('[data-reopen-confirm]').click()
        await expect.poll(() => modesOffered(chen.page), { timeout: 15_000 }).toContain('editing')
        withinBudget(log, 'editingAgainMs', Date.now() - reopened, budget(2_000))
        const view = await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: target.spec.id } })
        expect(Object.fromEntries(view.phases.map(p => [p.phase, p.state]))).toMatchObject({ requirements: 'approved', design: 'current' })

        await chooseMode(chen.page, 'editing')
        await expect(chen.page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
        chen.consoleGuard.allow(OFFLINE_ERRORS)
        await caretAtEndOf(chen.page, 'Overview')
        await chen.page.keyboard.press('Enter')
        await chen.page.evaluate(() => { const w = window as unknown as { offlineEvents: number }; w.offlineEvents = 0; addEventListener('offline', () => { w.offlineEvents++ }) })
        await chen.context.setOffline(true)
        await expect.poll(() => chen.page.evaluate(() => [navigator.onLine, (window as unknown as { offlineEvents: number }).offlineEvents]), { message: 'Chen\'s page is told it is offline' }).toEqual([false, 1])
        await expect(collabStatus(chen.page)).toHaveAttribute('data-collab-status', 'offline')
        await chen.page.keyboard.type(sentence)
        await offlineCopySaved(chen.page, `nexgile-spec-${chen.userId}-${designId}`)
        // reloaded while the document still cannot connect: the offline copy shows the sentence
        await chen.page.route(/\/collab-ticket$/, route => route.abort())
        await chen.context.setOffline(false)
        await chen.page.reload()
        await expect(chen.page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
        await expect(editorContent(chen.page)).toContainText(sentence)
        await expect(editorContent(asha)).not.toContainText(sentence)
        const back = Date.now()
        await chen.page.unroute(/\/collab-ticket$/)
        await expect(editorContent(asha)).toContainText(sentence, { timeout: 45_000 })
        withinBudget(log, 'backOnlineMs', Date.now() - back, budget(5_000))
        const stored = await untilStored(team, designId, md => md.includes(sentence), 'the offline sentence')
        expect(stored.split(sentence)).toHaveLength(2)
      })

      await log.step(14, 'The spec page, the work item page and the work item list pass axe', ['WEB-11', 'SPC-16', 'SPC-10'], async () => {
        await openDocument(asha, team, target, 'requirements')
        await expectNoSeriousViolations(asha)
        await asha.goto(specsPaths.item(team.orgSlug, KEY, 'NEX-1'))
        await expect(asha.locator('[data-work-item]')).toHaveAttribute('data-work-item', 'NEX-1')
        await expectNoSeriousViolations(asha)
        await asha.goto(`${specsPaths.project(team.orgSlug, KEY)}/items`)
        await expect(asha.locator('[data-work-item-row]')).toHaveCount(3, { timeout: 30_000 })
        await expectNoSeriousViolations(asha)
      })

      // AC: each of the four lists the project; "Acme Dev" is as it was
      for (const as of [undefined, ben.page, chen.page, vik.page]) {
        const listed = await clientOf(team, as).call('specs.projects.list', { params: { orgId: team.orgId }, query: { limit: 100 } })
        expect(listed.items.map(p => p.key)).toEqual([KEY])
      }
      if (acmeBefore) expect(await acmeCounts(platformClient(asha.request))).toEqual(acmeBefore)
      testInfo.annotations.push({ type: 'journey', description: `${Math.round((Date.now() - startedAt) / 1000)} s` })
      console.log(`[spc-18] journey in ${Math.round((Date.now() - startedAt) / 1000)} s; report ${JSON.stringify(log.report.steps.map(s => [s.step, s.pass, s.values]))}`)
    } finally {
      await chen.page.unroute(/\/collab-ticket$/).catch(() => {})
      await deleteWorkspaces(team.org).catch(() => {})
      void requestGuard
      void consoleGuard
    }
  })
})
