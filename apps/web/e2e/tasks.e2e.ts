/**
 * WEB-05 step 9: the person's tasks on a cloud workspace, in the shared app the web page runs, with the scripted model.
 *
 * One workspace is prepared per file and browser (a worker fixture, `taskWorkspace`): an organisation of its own, the
 * fake App on `hello-world`, the workspace created, trusted and opened, an AI connection with two models of the
 * scripted model, and the project set to start threads without asking. Each test then opens the project page on its
 * own signed-in page, sets what the model answers, and ends with WEB-11's axe check.
 *
 * - a chat: a streamed reply and Stop mid-stream; a permission prompt in Manual (Ask) answered Yes, then No; a plan
 *   accepted; switching the chat to the connection's other model;
 * - the project chat: a thread started, a message to it while it works, its question answered;
 * - a thread's work: Review changes with a line comment sent to the thread, Apply to my folder, resolve and reopen;
 * - the source control panel: a commit, pushed to the fake GitHub;
 * - the Tasks board: a task created and run; a schedule's Run now;
 * - a reload mid-turn; two tabs on one project; a viewer's "View only" banner and refused send.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { randomBytes } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { inContainer } from './support/door.ts'
import { deleteOrg, expect, fakeGithubHelpers, signInAs, startScriptedModel, test as base, type FakeGithubHelpers, type InstalledApp, type TestOrg } from './support/fixtures.ts'
import { recordOrg } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, gate, hasTools, lastToolCallName, personSaid, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, sentByHand } from './support/workspace.ts'
import { toastsHere } from './support/toasts.ts'

/** The file's workspace, ready on its project. */
interface TaskWorkspace {
  org: TestOrg
  workspace: Workspace
  installed: InstalledApp
  /** The project's `route` (`projects/project/<slug>`). */
  route: string
  /** The workspace page on the project. */
  address: string
  /** The connection's two models: the default one first. */
  models: [string, string]
  fakeGithub: FakeGithubHelpers
  /** What the model answers from now on (the reviewer always allows; a coordinator with nothing to do is silent). */
  script(respond: FakeResponder): void
  /** Every request the scripted model answered in this worker, newest last. */
  requests(): Array<{ body: unknown }>
}

const test = base.extend<object, { taskWorkspace: TaskWorkspace }>({
  taskWorkspace: [async ({ browser }, use, workerInfo) => {
    let respond: FakeResponder = () => undefined
    const model = await startScriptedModel((body) => {
      if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
      const turn = respond(body)
      if (turn) return turn
      return askedBy(body) === 'coordinator' ? { content: 'NO_REPLY' } : undefined
    }, { reply: 'OK.', aliases: 1 })
    const fake = fakeGithubHelpers()
    const context = await browser.newContext({ baseURL: stack.web })
    const page = await context.newPage()
    const owner = await signInAs(page, 'owner@acme.test')
    const hex = randomBytes(4).toString('hex')
    const made = (await platformClient(page.request).call('orgs.create', { body: { name: `E2E ${workerInfo.workerIndex} tasks ${hex}`, slug: `e2e-${workerInfo.workerIndex}-tasks-${hex}` } })).org
    const org: TestOrg = { id: made.id, slug: made.slug, name: made.name, owner: { email: owner.email, userId: owner.id } }
    recordOrg(org)
    try {
      const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub: fake.helpers, model })
      await startThreadsWithoutAsking(page, route)
      await context.close()
      await use({
        org,
        workspace,
        installed,
        route,
        address: `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`,
        models: [model.models[0]!, model.models[1]!],
        fakeGithub: fake.helpers,
        script(next) {
          respond = next
        },
        requests: () => model.requests,
      })
    } finally {
      await context.close().catch(() => {})
      await deleteWorkspaces(org).catch(() => {})
      await deleteOrg(org).catch((error: unknown) => console.warn(`[tasks] organisation ${org.slug} not deleted:`, error))
      await fake.dispose()
      await model.close()
    }
  }, { scope: 'worker', timeout: 600_000 }],
})

/** Opens the file's workspace on its project, as its owner. */
async function openProject(page: Page, ws: TaskWorkspace): Promise<void> {
  await signInAs(page, ws.org.owner.email, ws.address)
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
}

/** A new chat in the project, from the threads panel; resolves with its composer. */
async function newChat(page: Page): Promise<Locator> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  const composer = page.locator('[contenteditable="true"]').first()
  await expect(composer).toBeVisible({ timeout: 30_000 })
  // Session details opens beside a new chat and lies over the transcript once a plan preview takes the side
  const details = page.getByRole('button', { name: en('sessionDetails.close') })
  if (await details.isVisible()) await details.click()
  return composer
}

/** Types `text` into the open chat's composer and sends it. */
async function send(page: Page, text: string): Promise<void> {
  const composer = page.locator('[contenteditable="true"]').first()
  await composer.click()
  await page.keyboard.type(text)
  await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
}

/** Waits for every toast to go (one lies over the chat box's buttons while it shows). */
async function toastsGone(page: Page): Promise<void> {
  await expect(toastsHere(page)).toHaveCount(0, { timeout: 30_000 })
}

/** A message in the open chat's transcript. */
const said = (page: Page, text: string | RegExp) => page.getByRole('paragraph').filter({ hasText: text })

/** A chat's own request (offered tools: not a title or a suggestion) for a turn the person started with `cue`. */
const chatTurn = (body: unknown, cue: string): boolean => askedBy(body) === 'chat' && hasTools(body) && lastUserText(body).includes(cue)

/** How many tool results came back in this turn (since the person's message). */
function resultsThisTurn(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string }> })?.messages ?? []
  let count = 0
  for (let i = messages.length - 1; i >= 0 && messages[i]?.role !== 'user'; i--) if (messages[i]?.role === 'tool') count++
  return count
}

/** The `plansFolderPath` the runner's agent was told (its `<session_state>`). */
function plansFolder(body: unknown): string {
  const match = /plansFolderPath:\s*(\S+)/.exec(allMessagesText(body))
  if (!match) throw new Error('the request has no plansFolderPath in its session state')
  return match[1]!
}

test.describe('in a chat', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('a streamed reply stops mid-stream with Stop, keeps what it said, and the chat goes on', async ({ page, taskWorkspace }) => {
    const cue = `Stop check ${randomBytes(3).toString('hex')}`
    const firstPart = 'The first part of a long answer.'
    const never = gate()
    taskWorkspace.script((body) => {
      if (chatTurn(body, `${cue} again`)) return { content: 'The chat goes on after the stop.' }
      if (chatTurn(body, cue)) return { content: firstPart, holdUntil: never.promise }
      return undefined
    })
    await openProject(page, taskWorkspace)
    await newChat(page)
    await send(page, cue)
    await expect(said(page, firstPart)).toHaveCount(1, { timeout: 60_000 })
    const stop = page.getByRole('button', { name: en('chat.stopResponse') })
    await expect(stop).toBeVisible()
    await stop.click()
    await expect(stop).toHaveCount(0, { timeout: 30_000 })
    await expect(page.getByTestId('processing-indicator')).toHaveCount(0)
    await expect(said(page, firstPart)).toHaveCount(1)

    await send(page, `${cue} again`)
    await expect(said(page, 'The chat goes on after the stop.')).toHaveCount(1, { timeout: 60_000 })
    await expectNoSeriousViolations(page)
  })

  test('in Manual, a command asks first: Yes runs it, No refuses it and the model is told', async ({ page, taskWorkspace }) => {
    const hex = randomBytes(3).toString('hex')
    const allowCue = `Allow check ${hex}`
    const denyCue = `Deny check ${hex}`
    const commands = { [allowCue]: `printf 'ran-${hex}\\n' > /tmp/e2e-allow-${hex}.txt && cat /tmp/e2e-allow-${hex}.txt`, [denyCue]: `touch /tmp/e2e-deny-${hex}.txt` }
    taskWorkspace.script((body) => {
      for (const [cue, command] of Object.entries(commands)) {
        if (!chatTurn(body, cue)) continue
        if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] }
        if (lastMessageRole(body) === 'tool') return { content: `Tool said: ${toolResultTexts(body).at(-1)?.slice(0, 160) ?? ''}` }
      }
      return undefined
    })
    await openProject(page, taskWorkspace)
    await newChat(page)
    const chip = page.locator('[data-tutorial="permission-mode-dropdown"]')
    await chip.click()
    await page.getByRole('option', { name: new RegExp(`^${en('mode.ask')}(?![a-z])`) }).click()
    await expect(chip).toHaveAttribute('data-mode', 'ask')

    await send(page, allowCue)
    const yes = page.getByRole('button', { name: en('chat.permissionYes'), exact: true })
    const no = page.getByRole('button', { name: en('chat.permissionNo'), exact: true })
    await expect(yes).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText(`/tmp/e2e-allow-${hex}.txt`).filter({ visible: true }).first()).toBeVisible()
    await yes.click()
    await expect(said(page, `Tool said: ran-${hex}`)).toHaveCount(1, { timeout: 60_000 })

    await send(page, denyCue)
    await expect(no).toBeVisible({ timeout: 60_000 })
    await no.click()
    await expect(said(page, /Tool said: .*(denied|refused|declined|not allowed)/i)).toHaveCount(1, { timeout: 60_000 })
    await expectNoSeriousViolations(page)
  })

  test('a plan is accepted: Accept Plan, Yes and use auto mode, and the chat goes on with it', async ({ page, taskWorkspace }) => {
    const cue = `Plan check ${randomBytes(3).toString('hex')}`
    taskWorkspace.script((body) => {
      if (chatTurn(body, en('plan.approved')) && lastMessageRole(body) === 'user') return { content: 'Executing the plan now.' }
      if (!chatTurn(body, cue)) return undefined
      const plan = `${plansFolder(body)}/e2e-plan.md`
      if (lastMessageRole(body) === 'user') {
        return { toolCalls: [{ name: offeredToolName(body, /(^|_)write$/)!, arguments: { path: plan, content: '# Greeting plan\n\n1. Read src/greet.ts\n2. Greet the world for an empty name\n' } }] }
      }
      if (lastMessageRole(body) === 'tool' && resultsThisTurn(body) === 1) return { toolCalls: [{ name: offeredToolName(body, /SubmitPlan$/)!, arguments: { planPath: plan } }] }
      return undefined
    })
    await openProject(page, taskWorkspace)
    await newChat(page)
    await send(page, cue)
    const accept = page.getByRole('button', { name: en('plan.acceptPlan') })
    await expect(accept.first()).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText('Greet the world for an empty name').first()).toBeVisible()
    await accept.first().click()
    await page.getByRole('menuitem', { name: new RegExp(en('plan.acceptUseAutoMode')) }).click()
    await expect(said(page, en('plan.approved'))).toHaveCount(1, { timeout: 30_000 })
    await expect(said(page, 'Executing the plan now.')).toHaveCount(1, { timeout: 60_000 })
    await expect(page.getByRole('button', { name: en('plan.acceptPlan') })).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  test('switching the chat to the connection’s other model: the next turn goes to it', async ({ page, taskWorkspace }) => {
    const cue = `Model check ${randomBytes(3).toString('hex')}`
    const [first, second] = taskWorkspace.models
    taskWorkspace.script((body) => {
      if (!chatTurn(body, cue) || lastMessageRole(body) !== 'user') return undefined
      return { content: `Answered by ${(body as { model?: string }).model}.` }
    })
    await openProject(page, taskWorkspace)
    await newChat(page)
    await send(page, `${cue} one`)
    await expect(said(page, `Answered by ${first}.`)).toHaveCount(1, { timeout: 60_000 })

    await page.getByRole('button', { name: new RegExp(`^${first}`) }).first().click()
    // The menu names a model by its id made readable ("Scripted 19f1c6a0")
    await page.getByRole('menuitem').filter({ hasText: second.replace(/^scripted-/, '') }).first().click()
    await expect(page.getByRole('button', { name: new RegExp(`^${second}`) }).first()).toBeVisible({ timeout: 15_000 })
    await send(page, `${cue} two`)
    await expect(said(page, `Answered by ${second}.`)).toHaveCount(1, { timeout: 60_000 })
    await expectNoSeriousViolations(page)
  })
})

/** A request of the thread titled `title` (its brief names it). */
const threadOf = (body: unknown, title: string): boolean => askedBy(body) === 'thread' && allMessagesText(body).includes(title)

/** The coordinator's answer that starts `title` once the person's message holds `cue`; undefined otherwise. */
function starts(cue: string, title: string, task: string) {
  let started = false
  return (body: unknown) => {
    if (started || askedBy(body) !== 'coordinator' || !personSaid(body).includes(cue)) return undefined
    started = true
    return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task } }] }
  }
}

/** `report_to_project` with these arguments. */
const report = (body: unknown, args: Record<string, unknown>) => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: args }] })

/** Asks the project chat for something and waits for the thread's card. */
async function askProjectChat(page: Page, text: string, title: string): Promise<void> {
  const input = page.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(threadCard(page, title)).toBeVisible({ timeout: 60_000 })
}

/** Opens a thread's pane from its card in the project chat. */
async function openThread(page: Page, title: string): Promise<Locator> {
  await threadCard(page, title).getByTestId('thread-card-open').first().click()
  const pane = page.getByTestId('thread-pane')
  await expect(pane.getByRole('heading', { name: title })).toBeVisible()
  return pane
}

const paneState = (pane: Locator) => pane.locator('[data-thread-state]').first()

test.describe('threads', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('the project chat starts a thread; a message reaches it while it works, and its question is answered', async ({ page, taskWorkspace }) => {
    const hex = randomBytes(3).toString('hex')
    const title = `Payments ${hex}`
    const cue = `Set up payments ${hex}`
    const steer = `Use the sandbox keys ${hex}`
    const question = `Which provider should checkout use ${hex}?`
    const working = gate()
    const coordinator = starts(cue, title, 'Set up payments for checkout.')
    let questioned = false
    taskWorkspace.script((body) => {
      const start = coordinator(body)
      if (start) return start
      if (!threadOf(body, title)) return undefined
      // A report ends its turn
      if (lastMessageRole(body) === 'tool' && lastToolCallName(body)?.endsWith('report_to_project')) return { content: 'Reported.' }
      if (lastMessageRole(body) === 'user' && lastUserText(body).includes('PayPal')) return report(body, { outcome: 'finished', summary: 'Checkout uses PayPal with the sandbox keys.', did: 'Set up PayPal.' })
      if (!questioned && allMessagesText(body).includes(steer)) {
        questioned = true
        return report(body, { outcome: 'blocked', summary: 'Needs the payment provider.', did: 'Read checkout.', waits_on: 'Which provider to use', question: { text: question, suggestions: ['Stripe', 'PayPal'] } })
      }
      // It keeps working, a step at a time (its first step waits until the person has written to it), until the
      // words reach it at one of its next steps
      const bash = offeredToolName(body, /(^|_)bash$/)!
      if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: bash, arguments: { command: 'ls' } }], holdUntil: working.promise }
      if (resultsThisTurn(body) < 30) return { toolCalls: [{ name: bash, arguments: { command: 'sleep 1 && ls src' } }] }
      return { content: 'Never got the words.' }
    })
    await openProject(page, taskWorkspace)
    await askProjectChat(page, cue, title)
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'working', { timeout: 60_000 })

    // A message while it works, from the thread's own chat box (Enter sends now), once its first step is under way
    // (the model's answer held open): it reads it at its next step
    const pane = await openThread(page, title)
    await expect.poll(() => taskWorkspace.requests().some(r => threadOf(r.body, title) && hasTools(r.body)), { timeout: 60_000, intervals: [500] }).toBe(true)
    await pane.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type(steer)
    await page.keyboard.press('Enter')
    await expect(pane.getByText(steer).filter({ visible: true }).first()).toBeVisible()
    working.open()

    // Its question, answered with a suggestion
    const asked = pane.getByTestId('thread-question')
    await expect(asked.getByTestId('thread-question-text')).toHaveText(question, { timeout: 60_000 })
    await asked.getByRole('button', { name: 'PayPal', exact: true }).click()
    await expect(asked.getByTestId('thread-question-answer')).toHaveValue('PayPal')
    await asked.getByTestId('thread-question-send').click()
    await expect(paneState(pane)).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
    await expect(pane.getByTestId('thread-question')).toHaveCount(0)
    // The thread got the person's words within the turn it was working on: after its first step's result, with no
    // report before them
    const read = taskWorkspace.requests().find(r => threadOf(r.body, title) && allMessagesText(r.body).includes(steer))
    expect(read && toolResultTexts(read.body).length).toBeGreaterThan(0)
    expect(read && allMessagesText(read.body).includes('Needs the payment provider.')).toBe(false)
    await expectNoSeriousViolations(page)
  })

  test('Review changes: a line comment goes to the thread, which answers it; then resolve and reopen', async ({ page, taskWorkspace }) => {
    const hex = randomBytes(3).toString('hex')
    const title = `Readme note ${hex}`
    const cue = `Add a readme note ${hex}`
    const line = `Note ${hex}: run bun test before a push.`
    const comment = `Say which folder ${hex}`
    const coordinator = starts(cue, title, 'Add a note to README.md.')
    taskWorkspace.script((body) => {
      const start = coordinator(body)
      if (start) return start
      if (!threadOf(body, title)) return undefined
      const role = lastMessageRole(body)
      if (role === 'user' && lastUserText(body).includes(comment)) return report(body, { outcome: 'finished', summary: `Answered the comment: from the repository's root (${hex}).`, did: 'Replied.' })
      if (role === 'user') return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command: `printf '\\n%s\\n' '${line}' >> README.md` } }] }
      if (role === 'tool' && resultsThisTurn(body) === 1) return report(body, { outcome: 'finished', summary: 'Added the note to README.md.', did: 'One line in README.md.' })
      return { content: 'Reported.' }
    })
    await openProject(page, taskWorkspace)
    await askProjectChat(page, cue, title)
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 90_000 })

    const pane = await openThread(page, title)
    await pane.getByTestId('thread-pane-review').click()
    const file = page.getByTestId('thread-review').locator('[data-review-file="README.md"]')
    await expect(file).toHaveAttribute('data-status', 'modified', { timeout: 30_000 })
    const added = file.locator('[data-line-kind="added"]').filter({ hasText: line })
    await added.hover()
    await added.getByTestId('review-comment-line').click()
    const box = file.getByTestId('review-comment-box')
    await box.getByRole('textbox', { name: en('threads.review.comment') }).fill(comment)
    // Half a comment outlives a look at the thread's chat
    await page.getByTestId('review-close').click()
    await expect(box).toHaveCount(0)
    await pane.getByTestId('thread-pane-review').click()
    await expect(box.getByRole('textbox')).toHaveValue(comment, { timeout: 30_000 })
    await box.getByTestId('review-comment-send').click()
    await expect.poll(() => taskWorkspace.requests().some(r => threadOf(r.body, title) && lastUserText(r.body).includes(comment)), { timeout: 60_000 }).toBe(true)
    const sent = taskWorkspace.requests().find(r => threadOf(r.body, title) && lastUserText(r.body).includes(comment))!
    // The comment names its file, line and the quoted line
    expect(lastUserText(sent.body)).toContain('README.md')
    expect(lastUserText(sent.body)).toContain(line)
    await expect(paneState(pane)).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
    await page.getByTestId('review-close').click()

    // Resolve, then reopen from More actions
    await pane.getByTestId('thread-resolve').click()
    await expect(paneState(pane)).toHaveAttribute('data-thread-state', 'resolved')
    await pane.getByTestId('thread-pane-more').click()
    await page.getByTestId('thread-reopen').click()
    await expect(paneState(pane)).not.toHaveAttribute('data-thread-state', 'resolved', { timeout: 30_000 })
    await expect(pane.getByTestId('thread-resolve')).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  // LST-4: the output of a command goes to a file in /tmp, which is 1 GB of memory for the whole workspace
  test('threads that print 100 MB each: the others go on, the model gets the end of it, and the workspace keeps its room', async ({ page, taskWorkspace }) => {
    test.setTimeout(600_000)
    const hex = randomBytes(3).toString('hex')
    const [cue, meanwhile] = [`Print the long log ${hex}`, `Are you still there ${hex}`]
    const titles = Array.from({ length: 4 }, (_, i) => `Long log ${i + 1} ${hex}`)
    /** 100 MB in lines, three times, and then the end that counts. */
    const command = (title: string) => `yes 'one line of a very long log of ${hex}' | head -c 100000000; echo; echo 'the end of ${title}'`
    const RUNS = 3
    const results = new Map<string, string[]>()
    let isAsked = false
    taskWorkspace.script((body) => {
      if (askedBy(body) === 'coordinator') {
        if (lastMessageRole(body) === 'user' && lastUserText(body).includes(meanwhile)) return { content: `Yes, still here ${hex}.` }
        if (isAsked || !personSaid(body).includes(cue)) return undefined
        isAsked = true
        return { toolCalls: titles.map(title => ({ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: 'Print the log.' } })) }
      }
      const title = titles.find(one => threadOf(body, one))
      if (!title) return undefined
      if (lastMessageRole(body) === 'user' || (lastMessageRole(body) === 'tool' && resultsThisTurn(body) < RUNS)) return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command: command(title) } }] }
      if (lastMessageRole(body) === 'tool' && resultsThisTurn(body) <= RUNS + 1) {
        const said = toolResultTexts(body).at(-1) ?? ''
        results.set(title, [...(results.get(title) ?? []), said])
        // the model gets the end itself, a summary with the file that holds it, which it may read then, or the advice to ask for the end alone
        if (said.includes('its end was not') && resultsThisTurn(body) === RUNS) return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command: `{ ${command(title)}; } 2>&1 | tail -n 200` } }] }
        const file = /saved to: (\S+\/long_responses\/[\w.:-]+)/.exec(said)?.[1]
        if (file && resultsThisTurn(body) === RUNS) return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command: `tail -c 2000 '${file}'` } }] }
        return report(body, { outcome: 'finished', summary: 'Printed the log.', did: 'Nothing was changed.' })
      }
      return { content: 'Reported.' }
    })
    await openProject(page, taskWorkspace)
    await askProjectChat(page, cue, titles[0]!)
    // the project's own chat answers while they print
    const input = page.getByTestId('project-chat-input')
    await input.fill(meanwhile)
    await input.press('Enter')
    const asked = Date.now()
    await expect(page.getByText(`Yes, still here ${hex}.`).first()).toBeVisible({ timeout: 60_000 })
    const answeredMs = Date.now() - asked
    for (const title of titles) await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 300_000 })

    for (const title of titles) {
      const said = results.get(title)!
      expect(said.join('').length).toBeLessThan(100_000)
      expect(said.join('\n')).toContain(`the end of ${title}`)
    }
    const room = inContainer(taskWorkspace.workspace.id, "df -m /tmp | tail -1; cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.current 2>/dev/null | tr '\\n' ' '; ls -la /tmp | head -30")
    console.log(`[output] an answer meanwhile after ${answeredMs} ms; /tmp and memory: ${room}`)
    const used = Number(/(\d+)% \/tmp/.exec(room)?.[1])
    expect(used).toBeLessThan(40)
    expect(answeredMs).toBeLessThan(30_000)
    const pane = await openThread(page, titles[0]!)
    await expect(paneState(pane)).toHaveAttribute('data-thread-state', 'finished')
    await expectNoSeriousViolations(page)
  })

  test('Apply to my folder: a finished thread’s change lands in the project’s folder', async ({ page, taskWorkspace }) => {
    const hex = randomBytes(3).toString('hex')
    const title = `Changelog ${hex}`
    const cue = `Start a changelog ${hex}`
    const name = `CHANGELOG-${hex}.md`
    const coordinator = starts(cue, title, `Add ${name}.`)
    taskWorkspace.script((body) => {
      const start = coordinator(body)
      if (start) return start
      if (!threadOf(body, title)) return undefined
      const role = lastMessageRole(body)
      if (role === 'user') return { toolCalls: [{ name: offeredToolName(body, /(^|_)write$/)!, arguments: { path: name, content: `# Changelog ${hex}\n` } }] }
      if (role === 'tool' && resultsThisTurn(body) === 1) return report(body, { outcome: 'finished', summary: `Added ${name}.`, did: 'One new file.' })
      return { content: 'Reported.' }
    })
    await openProject(page, taskWorkspace)
    await askProjectChat(page, cue, title)
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 90_000 })
    const pane = await openThread(page, title)
    await pane.getByTestId('thread-pane-more').click()
    await page.getByTestId('thread-pane-apply').click()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('threads.apply.applied_one', { count: 1 }) })).toBeVisible({ timeout: 30_000 })

    // The file is in the project's own folder now: a chat's source control panel lists it as a change
    await toastsGone(page)
    await newChat(page)
    await page.getByRole('button', { name: en('sourceControl.title'), exact: true }).click()
    const panel = page.getByRole('region', { name: en('sourceControl.title') })
    await expect(panel.getByRole('list', { name: en('sourceControl.changes'), exact: true }).getByRole('listitem', { name })).toBeVisible({ timeout: 30_000 })
    await expectNoSeriousViolations(page)
  })
})

test.describe('the source control panel', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('a change committed on a new branch and published reaches the fake GitHub', async ({ page, taskWorkspace }) => {
    const hex = randomBytes(3).toString('hex')
    const name = `notes-${hex}.md`
    const branch = `e2e/notes-${hex}`
    const cue = `Write the notes ${hex}`
    taskWorkspace.script((body) => {
      if (!chatTurn(body, cue)) return undefined
      if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: offeredToolName(body, /(^|_)write$/)!, arguments: { path: name, content: `Notes ${hex}\n` } }] }
      return { content: `Wrote ${name}.` }
    })
    await openProject(page, taskWorkspace)
    await newChat(page)
    await send(page, cue)
    await expect(said(page, `Wrote ${name}.`)).toHaveCount(1, { timeout: 60_000 })

    await page.getByRole('button', { name: en('sourceControl.title'), exact: true }).click()
    const panel = page.getByRole('region', { name: en('sourceControl.title') })
    const changes = panel.getByRole('list', { name: en('sourceControl.changes'), exact: true })
    const staged = panel.getByRole('list', { name: en('sourceControl.stagedChanges'), exact: true })
    await expect(changes.getByRole('listitem', { name })).toBeVisible({ timeout: 30_000 })
    await panel.getByRole('button', { name: en('sourceControl.branch.pick', { branch: 'main' }) }).click()
    await page.getByPlaceholder(en('sourceControl.branch.search')).fill(branch)
    await page.getByRole('option', { name: en('sourceControl.branch.create', { name: branch }) }).click()
    await expect(panel.getByRole('button', { name: en('sourceControl.branch.pick', { branch }) })).toBeVisible({ timeout: 30_000 })

    await panel.getByRole('button', { name: en('sourceControl.stageFile', { file: name }) }).click()
    await expect(staged.getByRole('listitem', { name })).toBeVisible()
    await panel.getByRole('textbox', { name: en('sourceControl.commitMessage') }).fill(`Add ${name}`)
    await panel.getByRole('button', { name: en('sourceControl.commit'), exact: true }).click()
    await expect(staged.getByRole('listitem', { name })).toHaveCount(0, { timeout: 30_000 })
    await panel.getByRole('button', { name: en('sourceControl.publish') }).click()
    const repo = taskWorkspace.installed.repositories[0]!.fullName
    await expect.poll(() => taskWorkspace.fakeGithub.branches(repo), { timeout: 60_000, intervals: [1_000] }).toContain(branch)
    // "Published …" lies over the chat box until it goes
    await toastsGone(page)
    await expectNoSeriousViolations(page)

    // Back on main, as the other tests expect
    await panel.getByRole('button', { name: en('sourceControl.branch.pick', { branch }) }).click()
    await page.getByRole('option', { name: 'main', exact: true }).click()
    await expect(panel.getByRole('button', { name: en('sourceControl.branch.pick', { branch: 'main' }) })).toBeVisible({ timeout: 30_000 })
  })
})

test.describe('the Tasks board', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('a task made with Create & Run runs its subtask, passes its check and lands in Done', async ({ page, taskWorkspace }) => {
    const hex = randomBytes(3).toString('hex')
    const title = `Release notes ${hex}`
    const prompt = `List the changes since the last release ${hex}`
    const output = `Changes ${hex}: the README was updated.`
    taskWorkspace.script((body) => {
      if (askedBy(body) !== 'chat' || !hasTools(body) || lastMessageRole(body) !== 'user') return undefined
      const text = lastUserText(body)
      // The orchestrator checks the run against the goal once its subtask finished (TaskRunner's verification)
      if (text.includes(`The task "${title}" has finished running.`)) return { content: `The notes list the change.\n\nVERDICT: PASS` }
      if (text.includes(prompt)) return { content: output }
      return undefined
    })
    await signInAs(page, taskWorkspace.org.owner.email, `/o/${taskWorkspace.org.slug}/agents/w/${taskWorkspace.workspace.id}?route=board`)
    await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
    await page.getByRole('button', { name: en('kanban.newTask'), exact: true }).first().click()
    await page.getByPlaceholder(en('tasks.titlePlaceholder')).fill(title)
    await page.getByPlaceholder(en('tasks.goalPlaceholder')).fill('Release notes for the next version.')
    await page.getByRole('button', { name: en('kanban.addSubtask') }).click()
    await page.getByPlaceholder(en('tasks.subtaskTitlePlaceholder')).fill('List the changes')
    await page.getByPlaceholder(en('tasks.promptPlaceholder')).fill(prompt)
    await page.getByRole('button', { name: en('tasks.createAndRun') }).click()
    await expect(page.getByText(en('tasks.toastStarted'), { exact: true })).toBeVisible({ timeout: 60_000 })

    // The subtask's session ran the prompt, the orchestrator was asked to check it, and the task is Done
    await expect.poll(() => taskWorkspace.requests().some(r => lastUserText(r.body).includes(prompt)), { timeout: 90_000, intervals: [1_000] }).toBe(true)
    await expect.poll(() => taskWorkspace.requests().some(r => lastUserText(r.body).includes(`The task "${title}" has finished running.`) && lastUserText(r.body).includes(output)), { timeout: 90_000, intervals: [1_000] }).toBe(true)
    await page.goto(`/o/${taskWorkspace.org.slug}/agents/w/${taskWorkspace.workspace.id}?route=board`)
    const done = page.getByRole('region', { name: en('kanban.column.done') })
    await expect(done.getByText(title).first()).toBeVisible({ timeout: 90_000 })
    // From the keyboard, the subtasks of a card open in place: Enter on them opened the task's chats
    const subtasks = done.getByRole('button', { name: new RegExp(`^${en('kanban.subtasks')}`) }).first()
    await expect(subtasks).toHaveAttribute('aria-expanded', 'false')
    await subtasks.press('Enter')
    await expect(subtasks).toHaveAttribute('aria-expanded', 'true')
    await expect(done.getByRole('button', { name: /List the changes/ }).last()).toBeVisible()
    // Known issues of the shared app's board and lists, not of the cloud page (reported in #473's closing comment):
    // a session list row (an option) holds its sub-session toggle and label chips; a Recents row holds its sub-session
    // toggle (axe nested-interactive).
    await expectNoSeriousViolations(page, {
      allow: [
        { rule: 'nested-interactive', selector: 'button[role="option"].entity-row-btn' },
        { rule: 'nested-interactive', selector: 'button[data-history-mode]' },
      ],
    })
    // The task's chats leave Recents: the file's later tests share the workspace, and their axe checks read the list
    await page.evaluate(async (name) => {
      const api = (window as unknown as { electronAPI: { getSessions(): Promise<Array<{ id: string; name?: string; parentSessionId?: string }>>; deleteSession(id: string): Promise<void> } }).electronAPI
      const sessions = await api.getSessions()
      const orchestrator = sessions.find(s => s.name === name)
      for (const s of sessions.filter(s => orchestrator && (s.id === orchestrator.id || s.parentSessionId === orchestrator.id))) await api.deleteSession(s.id)
    }, title)
  })
})

test.describe('scheduled tasks', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('a scheduled task made on the project runs at once with Run now', async ({ page, taskWorkspace }) => {
    const hex = randomBytes(3).toString('hex')
    const name = `Digest ${hex}`
    const prompt = `Write the digest ${hex}`
    taskWorkspace.script((body) => {
      if (askedBy(body) === 'thread' && allMessagesText(body).includes(prompt)) {
        return lastMessageRole(body) === 'user' ? report(body, { outcome: 'finished', summary: `Digest ${hex} written.`, did: 'Wrote it.' }) : { content: 'Reported.' }
      }
      return undefined
    })
    await openProject(page, taskWorkspace)
    await page.getByTestId('project-more-menu').click()
    await page.getByTestId('project-menu-schedules').click()
    await page.getByRole('button', { name: en('projectSchedules.newButton') }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByPlaceholder(en('projectSchedules.namePlaceholder')).fill(name)
    await dialog.getByPlaceholder(en('projectSchedules.promptPlaceholder')).fill(prompt)
    await dialog.getByRole('button', { name: en('projectSchedules.save') }).click()
    await expect(dialog).toBeHidden()
    await page.getByRole('button', { name: en('projectSchedules.runNowLabel', { name }) }).click()
    await expect.poll(() => taskWorkspace.requests().some(r => askedBy(r.body) === 'thread' && allMessagesText(r.body).includes(prompt)), { timeout: 90_000, intervals: [1_000] }).toBe(true)
    await expect(page.getByText(en('projectSchedules.result.finished')).first()).toBeVisible({ timeout: 90_000 })
    await expectNoSeriousViolations(page)
  })
})

/** viewer@acme.test's user id once the viewer test added them to this worker's organisation. */
let viewerId: string | undefined

test.describe('coming back and several people', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('a reload mid-turn: the streaming reply shows finished, once', async ({ page, taskWorkspace }) => {
    const cue = `Reload check ${randomBytes(3).toString('hex')}`
    const reply = `${cue}: the answer that outlived the reload.`
    const release = gate()
    taskWorkspace.script((body) => (chatTurn(body, cue) && lastMessageRole(body) === 'user' ? { content: reply, holdUntil: release.promise } : undefined))
    await openProject(page, taskWorkspace)
    await newChat(page)
    await send(page, cue)
    await expect(said(page, reply)).toHaveCount(1, { timeout: 60_000 })
    await expect(page.getByTestId('processing-indicator')).toBeVisible()
    await page.reload()
    await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
    release.open()
    await expect(page.locator('[data-message-id]').filter({ hasText: reply })).toHaveCount(1, { timeout: 60_000 })
    await expect(page.getByTestId('processing-indicator')).toHaveCount(0, { timeout: 30_000 })
    await expect(page.getByTestId('user-message-time')).toHaveCount(1)
    await expectNoSeriousViolations(page)
  })

  test('two tabs on one project: both send, and each shows the other’s message', async ({ page, taskWorkspace }) => {
    const hex = randomBytes(3).toString('hex')
    const other = await page.context().newPage()
    await openProject(page, taskWorkspace)
    await openProject(other, taskWorkspace)
    for (const [from, to, words] of [[page, other, `From the first tab ${hex}`], [other, page, `From the second tab ${hex}`]] as const) {
      const input = from.getByTestId('project-chat-input')
      await input.fill(words)
      await input.press('Enter')
      await expect(to.locator('[data-chat-kind="user"]').filter({ hasText: words })).toHaveCount(1, { timeout: 2_000 })
    }
    for (const tab of [page, other]) await expect(tab.getByTestId('project-running-elsewhere')).toHaveCount(0)
    await expectNoSeriousViolations(other)
    await other.close()
    await expectNoSeriousViolations(page)
  })

  test('a viewer sees "View only" and no message box, and a send by hand is refused with one toast', async ({ page, taskWorkspace, addMember, signInAs: signIn }) => {
    const { org, workspace } = taskWorkspace
    // Once per worker: the organisation keeps the member for the file's other runs (`--repeat-each`)
    viewerId ??= await addMember(org, 'viewer@acme.test', 'editor')
    const userId = viewerId
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'viewer' } }))
    await signIn(page, 'viewer@acme.test', taskWorkspace.address)
    await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
    const banner = page.getByRole('status').filter({ hasText: en('cloud.workspace.viewOnly') })
    await expect(banner).toBeVisible()
    const words = `A viewer's words ${randomBytes(3).toString('hex')}`
    await expect(page.getByTestId('looks-only')).toHaveText(en('cloud.workspace.viewOnlyDescription'))
    await expect(page.getByTestId('project-chat-input')).toHaveCount(0)
    expect(await sentByHand(page, words)).toBe('refused')
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('cloud.workspace.viewOnlyRefused') })).toHaveCount(1, { timeout: 15_000 })
    await expect(page.locator('[data-chat-kind="user"]').filter({ hasText: words })).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })
})
