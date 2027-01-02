/**
 * The scripted model of the browser tests of stacks (PRQ-10, `stacked-prs.e2e.ts` and `stacked-prs-hosts.e2e.ts`): a coordinator that plans a stack as a card, and a
 * thread for each part that commits, pushes, opens its pull request into the branch below, and changes its part when a person or the app asks it to.
 */
import type { Page } from '@playwright/test'
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expect, type FakeGithubHelpers } from './fixtures.ts'
import { askedBy, personSaid, SHOW_BRANCH, threadBranchIn } from './scripted.ts'
import { en } from './session-checks.ts'

export interface StackPart {
  key: string
  title: string
  /** What its thread writes. Of a part that was taken out of a large branch: a file by which the script knows it. */
  file: string
  text: string
  /** Of a large branch: what of it is this part's. Its thread writes nothing. */
  files?: string[]
}

/** What a person writes to a thread, and what it does then: new text for its file. */
export const changeTo = (file: string, text: string): string => `Please write ${JSON.stringify({ file, text })}`
const asked = (said: string): { file: string; text: string } | undefined => {
  const at = said.lastIndexOf('Please write {')
  if (at < 0) return undefined
  const line = said.slice(at + 'Please write '.length)
  return JSON.parse(line.slice(0, line.indexOf('"}') + 2)) as { file: string; text: string }
}
/** The results of the calls since the newest message of a person or the app. */
function resultsNow(body: unknown): string[] {
  const messages = (body as { messages?: Array<{ role?: string }> }).messages ?? []
  return toolResultTexts({ messages: messages.slice(messages.findLastIndex(m => m.role === 'user') + 1) })
}

export interface StackAsk { /** In the person's words, by which the coordinator knows it. */ words: string; summary?: string; parts: readonly StackPart[]; more?: object }

/**
 * `opens`: whether a thread opens its pull request itself with `gh`; on the other code hosts the app does. `resolved`: what a thread makes of a file that
 * conflicts with the part below.
 */
export function stackModel(stacks: readonly StackAsk[], { opens = true, resolved = {} }: { opens?: boolean; resolved?: Record<string, string> } = {}) {
  const done = new Set<string>()
  const world = {
    /** The names of the tools that the coordinator was offered last. */
    offered: [] as string[],
    /** What `stack_threads` answered, in order. */
    answers: [] as string[],
    /** The first message of each thread by the title of its part, and what its commands answered. */
    briefs: new Map<string, string>(),
    said: new Map<string, string[]>(),
    /** What the app or a person asked of a thread after its first work. */
    later: [] as Array<{ title: string; text: string }>,
    respond(body: unknown): FakeTurn | undefined {
      const who = askedBy(body)
      if (who === 'coordinator') {
        world.offered = ((body as { tools?: Array<{ function?: { name?: string } }> }).tools ?? []).map(tool => tool.function?.name ?? '')
        const tool = offeredToolName(body, /stack_threads$/)
        const next = stacks.find(one => !done.has(one.words) && personSaid(body).includes(one.words))
        if (next && tool) {
          done.add(next.words)
          const parts = next.parts.map(({ key, title, file, text, files }) => ({ key, title, task: files ? `Write ${file}, commit: both are done. Read it.` : `Write ${file}, commit and push.\nWhat it says: ${JSON.stringify({ file, text })}`, done_when: [`${file} says it`], ...(files ? { files } : {}) }))
          return { toolCalls: [{ name: tool, arguments: { operation: 'post', summary: next.summary ?? 'One step after the other.', parts, ...next.more } }] }
        }
        if (lastMessageRole(body) === 'tool') world.answers.push(toolResultTexts(body).at(-1)!)
        return { content: 'NO_REPLY' }
      }
      if (who !== 'thread') return undefined
      const all = JSON.stringify((body as { messages?: unknown[] }).messages ?? [])
      const part = stacks.flatMap(one => one.parts).find(one => all.includes(`Write ${one.file}, commit`))
      if (!part) return { content: 'Seen.' }
      const bash = (command: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] })
      const write = ({ file, text }: { file: string; text: string }, words: string): FakeTurn => bash(`mkdir -p "$(dirname ${file})" && cat > ${file} <<'TEXT'\n${text}\nTEXT\ngit add -A && git commit -m "${words}"; ${SHOW_BRANCH}`)
      const push = (): FakeTurn => bash(`git push -u origin ${threadBranchIn(toolResultTexts(body))!}`)
      const [said, results] = [lastUserText(body), resultsNow(body)]
      world.said.set(part.title, toolResultTexts(body))
      if (lastMessageRole(body) !== 'tool' && !said.includes(`Write ${part.file}, commit`)) world.later.push({ title: part.title, text: said })
      // a conflict with the part below: the thread merges as it is told, and says what both sides mean
      const merge = /`(git merge --no-edit [^`]+)`/.exec(said)?.[1]
      if (merge) {
        const file = /has a conflict in: ([^\n,]+)\.\n/.exec(said)?.[1]
        if (results.length === 0) return bash(`${merge}; ${SHOW_BRANCH}`)
        if (results.length === 1 && file) return write({ file, text: resolved[file] ?? part.text }, 'Both sides')
        if (results.length === (file ? 2 : 1)) return push()
        return { content: 'It is merged.' }
      }
      const more = said.includes(`Write ${part.file}, commit`) ? undefined : asked(said)
      if (more) {
        if (results.length === 0) return write(more, `Change ${more.file}`)
        if (results.length === 1) return push()
        return { content: 'Changed.' }
      }
      if (!world.briefs.has(part.title) && said.includes(part.file)) world.briefs.set(part.title, said)
      if (!said.includes(part.file)) return { content: 'Seen.' }
      const below = /Your branch stands on `([^`]+)`/.exec(said)?.[1] ?? 'main'
      const report: FakeTurn = { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: `Wrote ${part.file}.`, did: 'One file.' } }] }
      const open = (): FakeTurn => bash(`gh pr create --base ${below} --head ${threadBranchIn(toolResultTexts(body))!} --title "$(cat <<'TITLE'\n${part.title}\nTITLE\n)" --body "Writes ${part.file}."`)
      const steps = [() => (part.files ? bash(SHOW_BRANCH) : write(part, `Write ${part.file}`)), push, ...(opens ? [open] : []), () => report]
      return steps[results.length]?.() ?? { content: 'Reported.' }
    },
  }
  return world
}

/** Whether the runner says that there are stacks here. */
export const hasStacks = (page: Page, route: string): Promise<boolean> =>
  page.evaluate(async (slug) => {
    const { electronAPI: api } = window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { getProject(workspaceId: string, slug: string): Promise<{ stacks?: boolean }> } } }
    const [workspace] = await api.getWorkspaces()
    return !!(await api.threads.getProject(workspace!.id, slug)).stacks
  }, route.split('/').at(-1)!)

/** What the page's own connection to the runner knows of the workstream's threads. */
export function threadsOf(page: Page, route: string) {
  return page.evaluate(async (slug) => {
    const { electronAPI: api } = window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { getProject(workspaceId: string, slug: string): Promise<{ threads: Array<{ id: string; title: string; folder: string; branch?: string; base?: string; pr?: { number: number; repo: string; state: string; mergeWhenReady?: boolean }; stack?: unknown; resolvedAt?: string }> }> } } }
    const [workspace] = await api.getWorkspaces()
    return (await api.threads.getProject(workspace!.id, slug)).threads
  }, route.split('/').at(-1)!)
}

/** One call of the app's own API for a thread of the workstream, by its title; the message of its refusal where it is refused. */
export async function onThread(page: Page, route: string, title: string, call: 'sendToThread' | 'refreshPr' | 'stackAction' | 'prAction' | 'setPrSwitch', ...args: unknown[]): Promise<string> {
  const thread = (await threadsOf(page, route)).find(one => one.title === title)
  if (!thread) throw new Error(`no thread ${title}`)
  return page.evaluate(async ({ slug, id, name, rest }) => {
    const { electronAPI: api } = window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: Record<string, (...args: unknown[]) => Promise<unknown>> } }
    const [workspace] = await api.getWorkspaces()
    return api.threads[name]!(workspace!.id, slug, id, ...rest).then(() => '', (error: Error) => error.message)
  }, { slug: route.split('/').at(-1)!, id: thread.id, name: call, rest: args })
}

/** Asks for the stack in the chat and presses **Start** on its card. */
export async function startStack(page: Page, words: string): Promise<void> {
  const input = page.getByTestId('project-chat-input')
  await input.fill(words)
  await input.press('Enter')
  const plan = page.getByTestId('plan-card').last()
  await expect(plan).toContainText(en('threads.stack.each'), { timeout: 60_000 })
  await plan.getByRole('button', { name: en('threads.cards.plan.start'), exact: true }).click()
  await expect(page.getByTestId('stack-card').last()).toBeVisible({ timeout: 60_000 })
}

/** The requests at the made-up GitHub by the titles of their parts, and what each shows. */
export function requestsOf(github: FakeGithubHelpers, repo: string) {
  const of = async (title: string) => (await github.pullRequests(repo)).find(p => p.title === title)
  return {
    of,
    shows: async (title: string) => (await github.pullRequestFiles(repo, (await of(title))!.number)).map(f => f.filename).sort(),
    /** All are open, each into the branch of the one before. */
    async stand(titles: readonly string[]) {
      await expect.poll(async () => (await github.pullRequests(repo)).filter(p => titles.includes(p.title)).length, { timeout: 400_000, intervals: [2_000], message: 'the pull requests of the stack' }).toBe(titles.length)
      const all = await Promise.all(titles.map(async title => (await of(title))!))
      expect(all.map(p => p.base.ref)).toEqual(['main', ...all.slice(0, -1).map(p => p.head.ref)])
      return all
    },
  }
}

const LONG = `Größe der Körbe <b>fett</b> 🧺 سلة المشتريات ${'sehr '.repeat(40)}`

/** The files of a workstream with so many stacks of four, as the app keeps them: all but the last 30 are over, and in those the lowest is merged. */
export function manyStacks(count: number) {
  const when = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString()
  const threads = Array.from({ length: count * 4 }, (_, n) => {
    const [of, place] = [Math.floor(n / 4), n % 4]
    const isOver = of < count - 30
    return {
      id: `thr_${n}`, title: n === count * 4 - 3 ? LONG.slice(0, 80) : `Part ${place + 1} of change ${of}`, task: 'x', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], startMode: 'manual', createdAt: when(n), startedAt: when(n), folder: '/data/gone', branch: `nexgile/thread-00000000/part-${n}`, base: 'origin/main',
      stack: { ...(place ? { on: `thr_${n - 1}` } : {}), size: { added: 10 * n, removed: n }, ...(place === 1 ? { landed: { base: 'origin/main', how: 'squash', at: when(n) } } : {}) },
      pr: { number: n + 1, url: `https://github.com/acme/shop/pull/${n + 1}`, repo: 'acme/shop', title: LONG.slice(0, 200), state: isOver || place === 0 ? 'merged' : 'open', checks: 'passing', review: 'approved', mergeable: 'mergeable', into: place > 1 ? `nexgile/thread-00000000/part-${n - 1}` : 'main', at: when(n) },
      lastReport: { at: when(n), report: { outcome: 'finished', summary: 'Done.', asked: 'x', did: 'x', assumed: [], couldNotReach: [], doneWhen: [] } },
      ...(isOver ? { resolvedAt: when(n) } : {}),
    }
  })
  const chat = Array.from({ length: count }, (_, of) => {
    const ids = [0, 1, 2, 3].map(place => `thr_${of * 4 + place}`)
    return [
      { id: `msg_c${of}`, at: when(of * 4), kind: 'plan_card', summary: `Change ${of}`, stack: {}, threads: ids.map((id, i) => ({ key: id, title: `Part ${i + 1} of change ${of}`, task: 'x', ...(i ? { waitsFor: [ids[i - 1]] } : {}) })) },
      { id: `msg_d${of}`, at: when(of * 4), kind: 'decision', cardId: `msg_c${of}`, action: 'start_plan', threadIds: ids },
    ]
  }).flat()
  return { threads, chat }
}
