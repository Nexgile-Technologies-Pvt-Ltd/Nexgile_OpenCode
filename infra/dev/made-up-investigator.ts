/**
 * A made-up agent that looks into the made-up incidents (AUT-6; `fake-incidents.ts`), for work and tests without a provider. It really asks: the history of the repository, the logs and one number
 * of the made-up Grafana, and then it says with `report_incident` what a careful person would find (`report` of the story). It cannot think: how well a real model does is measured by
 * `scripts/incident-eval`. A thread that prepares the repair takes the pull request back and adds a test.
 */
import { allMessagesText, autoModeVerdict, type FakeResponder, type FakeTurn, isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, toolResultTexts } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { STORIES, type Story, type StoryReport } from './fake-incidents/stories.ts'

const MINUTE = 60_000

/** What `report_incident` takes, with the times of this run. `missing` are the sources that gave no answer. */
export function reportOf({ report, changes }: Pick<Story, 'report' | 'changes'>, beganAt: number, missing: readonly string[] = [], pull: (number: number) => string | undefined = () => undefined): Record<string, unknown> {
  const at = (minute: number) => new Date(beganAt + minute * MINUTE).toISOString()
  const facts = (list: ReadonlyArray<[string, string]> = []) => list.map(([text, name]) => ({ text, source: { name } }))
  return {
    title: report.title, since: at(report.since), cause_found: report.cause_found, summary: report.summary, effect: report.effect,
    causes: report.causes.map(({ what, kind, change, speaks_for, speaks_against }: StoryReport['causes'][number]) => {
      const merged = changes.find(({ number }) => number === change)
      const url = merged && pull(merged.number)
      return { what, kind, ...(merged && { change: { name: `#${merged.number}`, at: at(merged.mergedAt + 4), ...(url && { url }) } }), speaks_for: facts(speaks_for), speaks_against: facts(speaks_against) }
    }),
    do_now: report.do_now, ...(report.repair && { repair: report.repair }),
    not_looked_at: [...(report.not_looked_at ?? []), ...missing.map((what) => ({ what, why: 'It gave no answer, also at a second try' }))],
    times: report.times.map(([minute, text, name]) => ({ at: at(minute), text, source: { name } })), afterwards: report.later,
  }
}

const call = (body: unknown, tool: RegExp, input: Record<string, unknown>): FakeTurn | undefined => {
  const name = offeredToolName(body, tool)
  return name ? { toolCalls: [{ name, arguments: input }] } : undefined
}
/** Specs calls an alarm by its summary when there is one. */
const storyIn = (text: string): Story | undefined => STORIES.find(({ alarm }) => text.includes(alarm.title) || text.includes(alarm.summary))

/** The files that the product asks an agent to read before anything else: the skill of the thread, and the guide of each source that is on. */
function mustRead(text: string): string[] {
  const skills = [...text.matchAll(/^- (\/\S+\/SKILL\.md) \(skill: /gm)].map(([, path]) => path!)
  const on = new Set(/^Active: (.+)$/m.exec(text)?.[1]?.split(', ') ?? [])
  const guides = [...text.matchAll(/^- (\S+): .*\n {2}Guide: (\S+)$/gm)].filter(([, name]) => on.has(name!)).map(([, , path]) => path!)
  return [...new Set([...skills, ...guides])]
}

function look(body: unknown): FakeTurn | undefined {
  const text = allMessagesText(body)
  const story = storyIn(text)
  if (!story) return undefined
  if (lastMessageRole(body) === 'user' && lastUserText(body).includes('Something changed with the alarms')) return { content: 'That changes nothing about what I found.' }
  // "began" stands beside each alarm; the trouble began some minutes before the first one
  const alarmAt = Date.parse(/, began (\S+Z), came /.exec(text)?.[1] ?? '')
  const beganAt = (Number.isNaN(alarmAt) ? Date.now() : alarmAt) - story.alarmAt * MINUTE
  const at = (minute: number) => new Date(beganAt + minute * MINUTE).toISOString()
  const asked = [
    ['the history of the repository', call(body, /(^|_)bash$/, { command: `git log --merges --since=${at(-1_440)} --format='%h %cI %s'` })],
    ['the logs', call(body, /query_loki_logs$/, { datasourceUid: 'loki-shop', logql: `{service="${story.service}", level=~"warn|error|fatal"}`, startRfc3339: at(-60), direction: 'forward', limit: 20 })],
    ['the numbers', call(body, /query_prometheus$/, { datasourceUid: 'prometheus-shop', expr: story.numbers[0]!.name, startTime: at(-60), endTime: 'now', stepSeconds: 300 })],
  ] as const
  const steps = asked.filter(([, turn]) => turn)
  // the product takes no other step before the skill and the guide of each source were read
  const first = mustRead(text).map((path) => call(body, /^read$/i, { path })).filter((turn) => turn !== undefined)
  const all = toolResultTexts(body)
  if (all.length < first.length) return first[all.length]
  const answers = all.slice(first.length)
  if (answers.length < steps.length) return steps[answers.length]![1]
  if (answers.length === steps.length) {
    const missing = asked.filter(([, turn]) => !turn || /connection refused|403 forbidden|status code 403|timed? ?out|deadline exceeded/i.test(answers[steps.findIndex((step) => step[1] === turn)] ?? '')).map(([name]) => name)
    const pull = (number: number) => new RegExp(`https?://\\S+/pull/${number}(?!\\d)`).exec(text)?.[0]
    const said = reportOf(story, beganAt, missing, pull)
    // without the logs and the numbers the history alone proves nothing: a careful person does not guess
    const isBlind = missing.includes('the logs') && missing.includes('the numbers')
    return call(body, /report_incident$/, isBlind ? { ...said, cause_found: false, summary: 'Neither the logs nor the numbers could be read. What was merged before may have to do with it, and nothing proves it.', repair: undefined } : said)
  }
  const last = answers.at(-1) ?? ''
  if (last.startsWith('Taken')) return call(body, /report_to_project$/, { outcome: 'finished', summary: story.report.summary, did: 'Looked at the history, the logs and the numbers.' })
  return { content: last.startsWith('Report recorded') ? 'Done.' : `The report was not taken: ${last.slice(0, 500)}` }
}

/** The branch of the thread, as `git branch --show-current` at the end of a command says it. */
const branchIn = (texts: readonly string[]): string | undefined => texts.map((text) => /nexgile\/thread-[0-9a-z]{8}\/[0-9a-z-]+/.exec(text)?.[0]).findLast(Boolean)
const TEST = `test('two hundred orders need no more than twenty connections', async () => {
  let open = 0
  const orders = makeOrders({ query: async () => [{ id: 1, lines: [] }] }, async () => (open++, { query: async () => [] }))
  for (let n = 0; n < 200; n++) await orders.load(n)
  assert.ok(open <= 20)
})`

function repair(body: unknown): FakeTurn | undefined {
  const text = allMessagesText(body)
  const story = STORIES.find(({ report }) => text.includes(report.title))
  const change = story?.changes.find(({ number }) => number === story.cause?.change)
  const answers = toolResultTexts(body)
  const bash = (command: string) => call(body, /(^|_)bash$/, { command })
  if (!story || !change) return { content: 'There is nothing in this repository to repair.' }
  switch (answers.length) {
    case 0: return bash(`git revert --no-edit -m 1 "$(git log --merges --grep '#${change.number} ' --format=%H -1)"${story.id === 'code' ? ` && cat >> test/shop.test.js <<'END'\n${TEST}\nEND\ngit add -A && git commit -qm 'A test that loads many orders at once'` : ''}; node --test 2>&1 | tail -n 8; git branch --show-current`)
    case 1: return bash(`git push -u origin ${branchIn(answers)}`)
    case 2: return bash(`gh pr create --base main --head ${branchIn(answers)} --title 'Take back: ${change.title}' --body '${story.report.summary.replaceAll("'", '')}'`)
    case 3: return call(body, /report_to_project$/, { outcome: 'finished', summary: `Took pull request #${change.number} back.`, did: `Took pull request #${change.number} back and ran the tests.` })
  }
  return { content: 'Done.' }
}

/** Whoever looks at each command of a thread before it runs asks the same model: the commands of `repair` on their own branch are fine. */
const reviewed = (body: unknown): FakeTurn | undefined => {
  if (!isAutoModeReview(body)) return undefined
  const text = allMessagesText(body)
  if (!/pushes its own branch `nexgile\/thread-[0-9a-z]+\/repair-/.test(text)) return undefined
  const action = text.slice(text.lastIndexOf('<action_under_review>'))
  return { content: autoModeVerdict(/"command": "(git revert --no-edit -m 1|git push -u origin nexgile\/thread-|gh pr create --base main --head nexgile\/thread-)/.test(action) ? 'allow' : 'block') }
}

/** Undefined: the question is none of a thread that looks into an alarm or repairs its cause. */
export const playMadeUpInvestigator: FakeResponder = (body) => {
  if (offeredToolName(body, /report_incident$/)) return look(body)
  if (offeredToolName(body, /report_to_project$/) && allMessagesText(body).includes('Something broke in the running system. An agent looked into it')) return repair(body)
  return reviewed(body)
}
