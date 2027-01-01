/**
 * SCN-7 (#2362): new code against public code, on the local stack with runner containers (`NEXGILE_DEV_RUNNERS=provider`; it skips without them), with a set of
 * two made-up open projects in the stack's object storage.
 *
 * - With the switch off a thread opens its pull request with a copied function as before, and nobody asks anything.
 * - With the rule "write it anew" the command does not run, the thread reads which lines are like which project and writes others. It runs once they are at the Git server.
 * - With the rule "name it" the pull request says project and licence, once, also when the runner is killed before the app looked at it. **Create PR** says it at once.
 */
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { OWN, READ_PAIRS, setOf, USUAL_SET, WAITING_LINE } from '../../platform-api/src/security/public-code/__tests__/made-up.ts'
import { platformScript, setFlag } from './support/admin.ts'
import { expect, test } from './support/fixtures.ts'
import { killRunner } from './support/killed-runner.ts'
import { runnerHears } from './support/runner-hears.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, landingPush, personSaid, SHOW_BRANCH, startThreadsWithoutAsking, threadBranchIn, threadCard } from './support/scripted.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

interface Job { title: string; file: string; code: string; /** What it writes in place of it when the pull request is refused. */ anew?: string; opens: boolean }

/** Starts one thread for each title; it writes its file, pushes, opens the pull request where it `opens` one itself, and reports. */
function model(jobs: readonly Job[]) {
  const started = new Set<string>()
  /** What the commands of each thread answered. */
  const said = new Map<string, string[]>()
  return {
    said,
    /** The branch of a thread, as its first command said it. */
    branchOf: (title: string) => threadBranchIn(said.get(title) ?? []),
    respond: (body: unknown): FakeTurn | undefined => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') {
        const next = jobs.find(t => !started.has(t.title) && personSaid(body).includes(t.title))
        if (!next) return { content: 'NO_REPLY' }
        started.add(next.title)
        return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title: next.title, task: `Write ${next.file}, commit and push.` } }] }
      }
      if (who !== 'thread') return undefined
      const messages = (body as { messages?: Array<{ role?: string }> }).messages ?? []
      const text = JSON.stringify(messages)
      const job = jobs.find(t => text.includes(`Write ${t.file}, commit`))
      if (!job) return { content: 'Seen.' }
      const bash = (command: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] })
      const write = (code: string, words: string) => `mkdir -p lib && cat > ${job.file} <<'CODE'\n${code}CODE\ngit add -A && git commit -m "${words}" && ${SHOW_BRANCH}`
      const report: FakeTurn = { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: `Wrote ${job.file}.`, did: 'One file.' } }] }
      const answers = toolResultTexts(body)
      said.set(job.title, answers)
      if (lastMessageRole(body) === 'user' && answers.length === 0) return bash(write(job.code, `Write ${job.file}`))
      if (lastMessageRole(body) !== 'tool') return { content: 'Seen.' }
      const open = () => bash(`gh pr create --base main --head ${threadBranchIn(answers)!} --title "${job.title}" --body "Written for ${job.title}."`)
      switch (answers.length) {
        case 1: return bash(landingPush(body))
        case 2: return job.opens ? open() : report
        case 3: return !job.opens ? { content: 'Reported.' } : job.anew ? bash(write(job.anew, `Write ${job.file} anew`)) : report
        // what is not pushed yet is not in the pull request
        case 4: return job.anew ? open() : { content: 'Reported.' }
        case 5: return bash(`git push origin ${threadBranchIn(answers)!}`)
        case 6: return open()
        case 7: return report
        default: return { content: 'Reported.' }
      }
    },
  }
}

async function runThread(page: Page, title: string): Promise<void> {
  const input = page.getByTestId('project-chat-input')
  await input.fill(title)
  await input.press('Enter')
  await expect(threadCard(page, title)).toBeVisible({ timeout: 60_000 })
  await expect(cardState(page, title)).toHaveAttribute('data-thread-state', /^(finished|resolved)$/, { timeout: 180_000 })
}

test.describe('new code against public code', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  let laid = false
  test.beforeAll(async () => {
    // the set of this machine stays, when somebody laid one there
    if (!(await platformScript(['scripts/public-code-set.ts', 'show'])).includes('There is no set')) return
    const folder = mkdtempSync(join(tmpdir(), 'public-code-'))
    writeFileSync(join(folder, 'made-up.set'), setOf(USUAL_SET))
    await platformScript(['scripts/public-code-set.ts', 'put', join(folder, 'made-up.set')])
    rmSync(folder, { recursive: true })
    laid = true
  })
  test.afterAll(async () => { if (laid) await platformScript(['scripts/public-code-set.ts', 'remove']) })

  test('a copied function: as before with the switch off, written anew, and named', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.skip(!laid, 'this stack has a set of its own: bun scripts/public-code-set.ts remove')
    test.setTimeout(900_000)
    allowFakeGithubFavicon(consoleGuard)
    const hex = randomBytes(3).toString('hex')
    // other names and another formatting are the same code
    const disguised = WAITING_LINE.replaceAll('WaitingLine', 'JobBuffer').replaceAll('items', 'cells').replaceAll('  ', '\t')
    const off: Job = { title: `Switched off ${hex}`, file: `lib/off-${hex}.js`, code: WAITING_LINE, opens: true }
    const anew: Job = { title: `Anew ${hex}`, file: `lib/anew-${hex}.js`, code: `// ours\n\n${disguised}`, anew: OWN, opens: true }
    const named: Job = { title: `Named ${hex}`, file: `lib/named-${hex}.js`, code: READ_PAIRS, opens: true }
    const button: Job = { title: `By the button ${hex}`, file: `lib/button-${hex}.js`, code: `${OWN}\n${READ_PAIRS}`, opens: false }
    const agents = model([off, anew, named, button])
    const scripted = await scriptedModel(agents.respond, { reply: 'Ready.' })
    const params = { orgId: org.id }
    const checks = () => asOwner(org, async client => (await client.call('publicCode.checks', { params, query: {} })).items)
    try {
      const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard })
      const repo = installed.repositories[0]!.fullName
      const requestOf = async (title: string) => (await fakeGithub.pullRequests(repo)).find(p => p.title === title)
      await startThreadsWithoutAsking(page, route, { prPollMinutes: 1 })

      // the switch is off: as before
      await runThread(page, off.title)
      expect(agents.said.get(off.title)![2]).toContain('/pull/')
      await expect(page.locator('[data-chat-kind="pr-card"]')).toHaveCount(1, { timeout: 120_000 })
      expect((await requestOf(off.title))!.body).not.toContain('public code')

      await setFlag('cloud.public_code_check', '--enabled', 'true', '--allow-org', org.slug)
      await asOwner(org, async (client) => {
        await expect.poll(async () => (await client.call('publicCode.overview', { params }).catch(() => null))?.set?.projects, { timeout: 330_000, intervals: [2_000], message: 'the switch is on and the set is read' }).toBe(2)
        const { settings } = await client.call('publicCode.overview', { params })
        await client.call('publicCode.settings', { params, body: { isOn: true, rules: { permissive: 'note', weak: 'note', strong: 'rewrite', unknown: 'note' }, waitsForCheck: false, allowed: [], version: settings.version } })
      })
      await runnerHears(workspace.id)
      expect(await checks()).toEqual([])

      // refused, written anew, opened
      await runThread(page, anew.title)
      const [, , refused, , behind, , opened] = agents.said.get(anew.title)!
      expect(refused).toContain('The pull request was not opened')
      expect(refused).toMatch(new RegExp(`${anew.file}, lines [345] to (?:2[89]|3\\d): `))
      expect(refused).toContain('lib/waiting-line.js of waiting-line 2.1.0 (GPL-3.0-only)')
      expect(behind).toContain('the branch at the Git server still has lines that are like public code')
      for (const text of [refused, behind]) expect(text).not.toContain('/pull/')
      expect(opened).toContain('/pull/')
      const second = (await requestOf(anew.title))!
      expect(await fakeGithub.readFile(repo, anew.file, second.head.sha)).toBe(OWN)
      expect((await fakeGithub.pullRequests(repo)).filter(p => p.title === anew.title)).toHaveLength(1)

      // named: the runner goes away before the app looked at the pull request
      await runThread(page, named.title)
      expect(agents.said.get(named.title)![2]).toContain('/pull/')
      await killRunner(page, org, workspace.id, route)
      const bodyOf = async (title: string) => (await requestOf(title))?.body ?? ''
      await expect.poll(() => bodyOf(named.title), { timeout: 180_000, intervals: [2_000] }).toContain('New lines that are like public code')
      const text = await bodyOf(named.title)
      expect(text).toContain(`Written for ${named.title}.`)
      expect(text).toMatch(new RegExp(`\`${named.file}\`, lines [12] to 1\\d: `))
      expect(text).toContain('`read-pairs 2.1.0 (MIT)`')

      await runThread(page, button.title)
      await threadCard(page, button.title).locator('[data-pr-action="create_pr"]').click()
      await expect.poll(async () => (await fakeGithub.pullRequests(repo)).length, { timeout: 60_000 }).toBe(4)
      const last = (await fakeGithub.pullRequests(repo)).find(p => p.body?.includes(button.file))!
      expect(last.body).toContain('`read-pairs 2.1.0 (MIT)`')
      for (const body of [await bodyOf(named.title), last.body!]) expect(body.split('New lines that are like public code')).toHaveLength(2)
      expect(await bodyOf(anew.title)).not.toContain('public code')
      // the one of before is looked at too, now that the organisation wants it
      await expect.poll(() => bodyOf(off.title), { timeout: 150_000, intervals: [2_000] }).toContain('These lines are to be written anew before this is merged.')

      // the record says what was found, and the check of the lines that were written anew found nothing
      const all = await checks()
      const of = (job: Job) => all.filter(c => c.branch === agents.branchOf(job.title)).map(c => ({ outcome: c.outcome, state: c.state, found: c.hits.map(h => [h.path, h.project.name, h.action]) }))
      expect(of(off)).toEqual([{ outcome: 'rewrite', state: 'checked', found: [[off.file, 'waiting-line', 'rewrite']] }])
      expect(of(anew)).toEqual([
        { outcome: 'free', state: 'checked', found: [] },
        { outcome: 'rewrite', state: 'checked', found: [[anew.file, 'waiting-line', 'rewrite']] },
      ])
      for (const job of [named, button]) expect(of(job)).toEqual([{ outcome: 'noted', state: 'checked', found: [[job.file, 'read-pairs', 'note']] }])
    } finally {
      await deleteWorkspaces(org).catch(() => {})
      await setFlag('cloud.public_code_check', '--enabled', 'false').catch(() => {})
    }
  })
})
