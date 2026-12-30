/**
 * GitHub (ACT-8, #2142), from an issue to a pull request, with the real program as processes of its own. They are killed again and again, also in the moment
 * in which GitHub has done its work and the answer is still on its way. Each issue that somebody writes starts one run: a branch, one commit with three files
 * that stand there completely or not at all, one pull request as a draft that names the issue, and one comment. GitHub keeps no key of ours for any of them.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakeApps, githubSignature, githubToken, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { allDone, names, runsOf, untilSame } from './falling-programs.ts'
import { type Decided, entry, filesOfOffice, FREE } from './google-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(480_000)
/** Nobody hears any more what a killed program was told. The next one asks again a minute later, at most three times, and may fall as well. */
const AFTER_FALLS_MS = 330_000

const [KILLS, ISSUES] = [Number(process.env.KILLS ?? 52), Number(process.env.ISSUES ?? 50)]
const SHOP = 'acme/shop'
const EVENTS = 'made-up-secret-of-the-shop-0123456789'
const AGAIN = { retry: { attempts: 5, wait: '1s' } }
const FINAL = { effect: 'final', undo: null, ...FREE }
/** A call that never got there three times counts as not done half a minute after the last one, in place of five minutes. */
const SOON = { late: '30s' }

const at = (id: string, decided: Omit<Decided, 'app' | 'connection'>) => entry(id, { values: { repo: SHOP }, ...decided, app: 'github', connection: 'office' })
const files = filesOfOffice(
  { office: { kind: 'app', app: 'github', title: 'The code of the shop', access: 'itself' } },
  at('one-issue', { action: 'read-issue', title: 'One issue', takes: ['issue'] }),
  at('branches', { action: 'list-branches', title: 'The branches', takes: ['words'] }),
  at('commits', { action: 'list-commits', title: 'The commits of a branch', takes: ['branch'] }),
  at('pulls', { action: 'find-pull-requests', title: 'The pull requests', takes: ['state'], values: { repos: [SHOP] } }),
  at('comments', { action: 'read-comments', title: 'The comments of an issue', takes: ['issue'] }),
  at('branch', { action: 'make-branch', title: 'Make a branch', takes: ['branch'], undo: 'away', decides: { ...FREE, key: ['${input.branch}'], check: { ...SOON, read: 'branches', with: { words: '${input.branch}' }, expect: 'contains(pick(${output}, "branch"), ${input.branch})' } } }),
  at('commit', { action: 'make-commit', title: 'Make a commit', takes: ['branch', 'message', 'files'], undo: 'away', decides: { ...FREE, effect: 'compensated', key: ['${input.branch}'], check: { ...SOON, read: 'commits', with: { branch: '${input.branch}' }, expect: 'contains(pick(${output}, "message"), ${input.message})' } } }),
  at('pull', { action: 'make-pull-request', title: 'Open a pull request', takes: ['from', 'title', 'text', 'draft'], undo: 'close', decides: { ...FREE, key: ['${input.from}'], check: { ...SOON, read: 'pulls', with: { state: 'open' }, expect: 'true' } } }),
  // the branch belongs to the run, so what the run has written there goes with it
  at('away', { action: 'delete-own-branch', title: 'Delete the branch', takes: ['branch'], decides: { ...FINAL, key: ['${input.branch}'], check: { ...SOON, read: 'branches', with: { words: '${input.branch}' }, expect: 'not contains(pick(${output}, "branch"), ${input.branch})' } } }),
  at('close', { action: 'close-pull-request', title: 'Close the pull request', takes: ['pull'], decides: { ...FINAL, key: ['${input.pull}'], check: { ...SOON, read: 'pulls', with: { state: 'open' }, expect: 'not contains(pick(${output}, "pull"), ${input.pull})' } } }),
  at('say', { action: 'write-comment', title: 'Write a comment', takes: ['issue', 'text'], decides: { ...FINAL, key: ['${input.issue}'], check: { ...SOON, read: 'comments', with: { issue: '${input.issue}' }, expect: 'len(${output}) > 0' } } }),
  ['workflows/repair.yaml', JSON.stringify({
    id: 'repair', title: 'Prepare a repair', time_zone: 'Europe/Berlin', case: { key: '${input.title}' },
    triggers: [{ id: 'written', kind: 'app', connection: 'office', start: 'issue-made', version: '1', with: { repo: SHOP }, input: { issue: '${output.issue}', title: '${output.title}' } }],
    input: { type: 'object', properties: { issue: { type: 'integer' }, title: { type: 'string', maxLength: 100 } }, required: ['issue', 'title'] },
    steps: [
      { id: 'look', title: 'Read it', kind: 'read', read: 'one-issue', with: { issue: '${input.issue}' }, ...AGAIN, on_failure: 'stop' },
      { id: 'branch', title: 'A branch of its own', kind: 'action', action: 'branch', with: { branch: 'agent/${input.title}' }, ...AGAIN, on_failure: 'stop' },
      {
        id: 'commit', title: 'The change', kind: 'action', action: 'commit', ...AGAIN, on_failure: 'stop',
        with: { branch: 'agent/${input.title}', message: 'Repair ${input.title}', files: ['price', 'test', 'note'].map((name) => ({ path: `repairs/\${input.title}/${name}.txt`, text: `The ${name} of \${steps.look.output.title}` })) },
      },
      { id: 'pull', title: 'The proposal', kind: 'action', action: 'pull', with: { from: 'agent/${input.title}', title: 'Repair ${input.title}', text: 'Repairs #${input.issue}.', draft: true }, ...AGAIN, on_failure: 'stop' },
      { id: 'say', title: 'Tell it', kind: 'action', action: 'say', with: { issue: '${input.issue}', text: 'A person can look at #${steps.pull.output.pull} now.' }, ...AGAIN, on_failure: 'stop' },
    ],
    deadline: '1d',
  })],
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A branch is made first', workflow: 'repair', input: { issue: 2, title: 'one' }, must: true, expect: { actions: [{ action: 'branch', times: 1 }] } })],
)

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems
const state = () => apps.state('github') as any

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  const office = { settings: { app: 'github', sign_in: 'key' }, key: githubToken('eddie'), events: EVENTS, workflows: ['repair'] }
  programs = await ProgramsWithSystems.open(line, { office }, files, ['connections'])
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

/** Mia writes an issue, and GitHub tells it. It tells it once: when nobody hears it, the program finds it when it asks by itself. */
async function writes(title: string): Promise<void> {
  await apps.do('github', 'issue', { title, person: 'mia' })
  const body = JSON.stringify({ action: 'opened', issue: { number: 1 }, repository: { full_name: SHOP } })
  const [program] = programs.running
  if (!program) return
  await fetch(`${program.url}/api/v1/connection-events/finance.office`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'issues', 'x-hub-signature-256': githubSignature(EVENTS, body) }, body }).catch(() => undefined)
}
/** What stands there of the runs whose names begin so: everything that a run makes, as often as it is there. */
async function there(prefix: string) {
  const { issues, branches, pulls } = state()
  const own = Object.keys(branches[SHOP]).filter((name) => name.startsWith(`agent/${prefix}`)).sort()
  const ask = async (path: string) => (await fetch(`${apps.url}/api.github.com/repos/${SHOP}${path}`, { headers: { authorization: `Bearer ${githubToken('eddie')}`, 'user-agent': 'test' } })).json() as Promise<any>
  const of = (all: any[], before: string) => all.filter(({ title }) => title.startsWith(`${before}${prefix}`))
  const numbers = new Map(of(issues, '').map(({ issue, title }) => [title, issue.split('#')[1]]))
  return {
    branches: own,
    // since the main branch, so a second commit is seen, and one with a part of its files
    commits: await Promise.all(own.map(async (name) => { const { commits, files } = await ask(`/compare/main...${encodeURIComponent(name)}`); return [commits.map(({ commit }: any) => commit.message), files.map(({ filename }: any) => filename).sort()] })),
    pulls: of(pulls, 'Repair ').map(({ title, from, into, isDraft, state: is }) => [title, from, into, isDraft, is]).sort(),
    // the number of the issue, as the text of the pull request and the comment say it
    names: of(issues, 'Repair ').map(({ title, text }) => [title, text === `Repairs #${numbers.get(title.replace('Repair ', ''))}.`]).sort(),
    comments: of(issues, '').map(({ title, comments }) => [title, comments.length]).sort(),
  }
}
const wanted = (titles: readonly string[]) => ({
  branches: titles.map((title) => `agent/${title}`), commits: titles.map((title) => [[`Repair ${title}`], ['note', 'price', 'test'].map((name) => `repairs/${title}/${name}.txt`)]),
  pulls: titles.map((title) => [`Repair ${title}`, `acme:agent/${title}`, 'main', true, 'open']), names: titles.map((title) => [`Repair ${title}`, true]), comments: titles.map((title) => [title, 1]),
})
/** The next look is minutes away: nobody waits for it here. */
const lookNow = () => programs.t.owner`update app_starts set next_at = now()`

test(`two programs are killed ${KILLS} times while ${ISSUES} issues come: each has one branch, one whole commit, one pull request and one comment`, async () => {
  const [titles, before] = [names('R-', ISSUES), state().branches[SHOP].main]
  const falls = await programs.fallWhile(KILLS, () => Promise.all(titles.map(async (title) => (await Bun.sleep(Math.random() * KILLS * 550), writes(title)))))
  await lookNow()
  await untilSame('the runs', () => runsOf(programs.t, 'repair', 'R-'), allDone(titles), AFTER_FALLS_MS)
  expect(await there('R-')).toEqual(wanted(titles))
  expect(state().branches[SHOP].main).toBe(before)
  expect(await programs.unknown()).toEqual([])
  console.log(`${falls} falls, ${titles.length} issues, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  // else nothing was tried
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
})

test('the database is away for 30 seconds while issues come: each has everything once', async () => {
  const titles = ['away-a', 'away-b', 'away-c', 'away-d']
  const program = await programs.withoutDatabase(30_000, () => titles.map((title) => writes(title)))
  await lookNow()
  await untilSame('the runs', () => runsOf(programs.t, 'repair', 'away'), allDone(titles))
  expect(await there('away')).toEqual(wanted(titles))
  expect(program.child.exitCode).toBeNull()
})

test('GitHub takes only so many changes in a minute: the steps wait as long as it says, and nothing is lost', async () => {
  const titles = names('W-', 12)
  await apps.fault({ fault: 'limit_429', service: 'github', method: 'POST', path: '/repos/', times: 15, retry_after: 2 } as never)
  await Promise.all(titles.map((title) => writes(title)))
  await lookNow()
  await untilSame('the runs', () => runsOf(programs.t, 'repair', 'W-'), allDone(titles))
  expect(await there('W-')).toEqual(wanted(titles))
})

test('no secret is in the log of a program or in a table afterwards', async () => {
  expect(await programs.keysSeen()).toEqual([])
  await programs.stopAll()
})
