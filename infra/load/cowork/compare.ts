/**
 * Whether both sides say the same after a trouble (LST-4): what those outside were told that it was taken, what the platform's database holds, and what
 * the workspaces did. Each thing has to be there once, in the same state on every side, and nothing may hang. It is asked again and again until it holds,
 * for five minutes at most.
 */
import { TASK_START_LIMITS } from '@nexgile/platform-client'
import type { Held } from './runner.ts'
import type { Load } from './load.ts'
import type { CoworkWorld } from './world.ts'

export interface Difference {
  /** What is wrong: `lost`, `doubled`, `differs` or `hangs`. */
  kind: 'lost' | 'doubled' | 'differs' | 'hangs'
  what: string
  count: number
  example: string
}
export interface Comparison {
  /** Milliseconds until both sides said the same; null: they did not within the time. */
  afterMs: number | null
  differences: Difference[]
  /** How many things were looked at. */
  looked: { messages: number; threads: number; threadMessages: number; pullRequests: number; jobs: number }
}

/** What the target allows. */
export const WITHIN_MS = 5 * 60_000
/**
 * So long something may be on its way without being called lost or stuck: a run takes a few seconds, and what a runner tells comes a moment later. Until
 * then it is open, and both sides do not say the same yet.
 */
const ON_ITS_WAY_MS = 45_000

/** Rows by a key, and how many there are of each. */
const counted = <T>(all: Iterable<T>, key: (one: T) => string): Map<string, number> => {
  const out = new Map<string, number>()
  for (const one of all) out.set(key(one), (out.get(key(one)) ?? 0) + 1)
  return out
}

/**
 * Which messages the platform tidied away: of those that a limit of their task skipped it keeps the latest hundred, so an older one is not lost. A task of
 * a real workspace gets there after an hour. Two that come in the same moment get their numbers in another order than their times: ten numbers of leeway.
 */
export function tidied(rows: ReadonlyArray<{ workspace: string; task: string; number: number; state: string; reason: string | null }>): (address: { workspaceId: string; taskId: string }, number: number) => boolean {
  const skipped = new Map<string, number[]>()
  for (const { workspace, task, number, state, reason } of rows) {
    if (state !== 'skipped' || !reason?.startsWith('limit')) continue
    const key = `${workspace} ${task}`
    skipped.set(key, [...(skipped.get(key) ?? []), number])
  }
  const oldest = new Map([...skipped].filter(([, numbers]) => numbers.length >= TASK_START_LIMITS.skipped).map(([key, numbers]) => [key, Math.min(...numbers)]))
  return ({ workspaceId, taskId }, number) => number < (oldest.get(`${workspaceId} ${taskId}`) ?? -Infinity) + 10
}

interface Now {
  differences: Difference[]
  /** What is still on its way, by what it is. */
  open: Map<string, number>
  looked: Comparison['looked']
}

/** All that is wrong now. `until`: only what was taken before this moment has to be there on both sides. */
export async function differencesNow(world: CoworkWorld, load: Load, until: number): Promise<Now> {
  const { sql } = world
  const found = new Map<string, Difference>()
  const says = (kind: Difference['kind'], what: string, example: string): void => {
    const one = found.get(`${kind} ${what}`)
    if (one) one.count++
    else found.set(`${kind} ${what}`, { kind, what, count: 1, example })
  }
  const open = new Map<string, number>()
  /** Wrong when it is old, else open. */
  const unless = (isYoung: boolean, kind: Difference['kind'], what: string, example: string): void => {
    if (isYoung) open.set(what, (open.get(what) ?? 0) + 1)
    else says(kind, what, example)
  }
  const old = new Date(Date.now() - ON_ITS_WAY_MS)
  // the workspaces first: what they do between the two looks is there in the database, and not the other way round
  const told = [...load.threads.values()].filter(({ at }) => at <= until).map(one => ({ ...one, messages: one.messages.filter(message => message.at <= until) }))
  const held: Held = await world.held()

  // ── messages at addresses: taken once, run once, told once ────────────────
  const rows = await sql<Array<{ id: string; workspace: string; task: string; number: number; state: string; reason: string | null; taken: boolean; old: boolean }>>`
    select id, workspace_id as workspace, task_id as task, number, state, reason, taken_at is not null as taken, coalesce(taken_at, received_at) < ${old} as old
    from cowork_task_messages where number is not null`
  const byNumber = new Map(rows.map(row => [`${row.workspace} ${row.task} ${row.number}`, row]))
  const isTidied = tidied(rows)
  const runs = new Map(held.runs.map(run => [run.id, run]))
  const seen = new Set<string>()
  for (const [id, sent] of load.messages) {
    if (sent.at > until) continue
    const key = `${sent.address.workspaceId} ${sent.address.taskId} ${sent.number}`
    if (seen.has(key)) says('doubled', 'two messages have the same number', `${key} (${id})`)
    seen.add(key)
    const row = byNumber.get(key)
    if (!row) {
      if (!isTidied(sent.address, sent.number)) says('lost', 'a message that was taken is not in the database', key)
    }
    else if (row.state === 'waiting') unless(!row.old, 'hangs', 'a message still waits for its workspace', `${row.id} ${row.reason ?? ''}`)
    else if (row.taken && !runs.has(row.id)) unless(!row.old, 'lost', 'the platform says that a message was handed over, and the workspace never had it', row.id)
    else if (runs.get(row.id)?.isTold && row.state !== 'finished') unless(!row.old, 'differs', 'a run is finished in the workspace and not on the platform', `${row.id} is ${row.state}`)
  }
  const acknowledged = new Set([...load.messages.values()].map(({ address, number }) => `${address.workspaceId} ${address.taskId} ${number}`))
  for (const row of rows) if (row.old && !acknowledged.has(`${row.workspace} ${row.task} ${row.number}`) && load.open.messages === 0) says('differs', 'a message is in the database that nobody was told of', `${row.id} ${row.number}`)
  for (const [key, n] of counted(held.runs, run => `${run.workspaceId} ${run.taskId} ${run.number}`)) if (n > 1) says('doubled', 'a message ran more than once', key)

  // ── threads from outside ──────────────────────────────────────────────────
  const threads = await sql<Array<{ id: string; key: string; state: string; old: boolean }>>`
    select id, door_key as key, state, updated_at < ${old} as old from cowork_threads`
  const threadRows = new Map(threads.map(row => [row.id, row]))
  const played = new Map(held.threads.map(one => [one.id, one]))
  for (const thread of told) {
    const row = threadRows.get(thread.id)
    const there = played.get(thread.id)
    if (!row) says('lost', 'a thread that was started is not in the database', thread.id)
    else if (!there) unless(!row.old, row.state === 'queued' || row.state === 'starting' ? 'hangs' : 'lost', 'a thread never came to its workspace', `${row.id} is ${row.state}`)
    else if (row.old && row.state !== there.state) says('differs', 'a thread has another state in its workspace', `${row.id}: ${row.state}, there ${there.state}`)
  }
  const asked = await sql<Array<{ id: string; thread: string; state: string; old: boolean }>>`
    select id, thread_id as thread, state, coalesce(taken_at, created_at) < ${old} as old from cowork_thread_messages`
  const messageRows = new Map(asked.map(row => [row.id, row]))
  let threadMessages = 0
  for (const thread of told) {
    const taken = counted(played.get(thread.id)?.messages ?? [], id => id)
    for (const { id } of thread.messages) {
      const row = messageRows.get(id)
      threadMessages++
      if (!row) says('lost', 'a message to a thread is not in the database', id)
      else if (row.state === 'waiting') unless(!row.old, 'hangs', 'a message to a thread still waits', id)
      else if (row.state === 'taken' && !taken.has(id)) unless(!row.old, 'lost', 'the platform says that a thread has a message, and the thread never had it', id)
    }
    for (const [id, n] of taken) if (n > 1) says('doubled', 'a thread has a message twice', id)
  }

  // ── reviews of pull requests ──────────────────────────────────────────────
  const reviews = await sql<Array<{ repository: string; number: number; sha: string; status: string; reported: boolean }>>`
    select r.full_name as repository, p.pr_number as number, p.head_sha as sha, p.status, p.reported_at is not null as reported from pull_request_reviews p join repositories r on r.id = p.repository_id`
  const reviewOf = new Map(reviews.map(row => [`${row.repository}/${row.number}@${row.sha}`, row]))
  for (const pull of load.pulls) {
    if (pull.at > until) continue
    const isYoung = pull.at > Date.now() - 2 * ON_ITS_WAY_MS
    const there = world.github.state.pull(pull.repository, pull.number)
    const head = there && world.github.state.headSha(there)
    const name = `${pull.repository}/${pull.number}`
    if (!there || !head) continue
    const row = reviewOf.get(`${name}@${head}`)
    // GitHub sends each event once: the platform asks again for what could not be delivered (lost-deliveries.ts)
    if (!row) unless(isYoung, 'lost', 'a pull request got no review', name)
    else if (row.status === 'queued' || row.status === 'running') unless(isYoung, 'hangs', 'a review did not end', `${name} is ${row.status}`)
    else if (row.status !== 'completed' || !row.reported) unless(isYoung, 'differs', 'a review did not get to its end', `${name} is ${row.status}`)
    const comments = there.comments.length
    if (comments > 1) says('doubled', 'a pull request has more than one comment of the review', `${name}: ${comments}`)
    const checks = world.github.state.checkRuns.filter(run => run.repo === pull.repository && run.headSha === head).length
    if (checks > 1) says('doubled', 'a pull request has the check of the review more than once', `${name}: ${checks}`)
  }

  // ── what the platform still has to do ─────────────────────────────────────
  const jobs = await sql<Array<{ kind: string; status: string; error: string | null }>>`
    select kind, status, last_error as error from jobs
    where status = 'dead' or (status in ('queued', 'failed') and run_at < now() - interval '60 seconds') or (status = 'running' and locked_until < now() - interval '60 seconds')`
  for (const job of jobs) says(job.status === 'dead' ? 'lost' : 'hangs', `a job is ${job.status}: ${job.kind}`, (job.error ?? '').slice(0, 200))
  if (held.waiting > held.runs.length / 10 + 200) says('hangs', 'the workspaces have news that nobody took', `${held.waiting} of them`)
  for (const line of held.refused) says('lost', 'the platform refused what a workspace told', line)

  return { differences: [...found.values()], open, looked: { messages: load.messages.size, threads: load.threads.size, threadMessages, pullRequests: load.pulls.length, jobs: jobs.length } }
}

/** Asks until nothing is wrong. */
export async function compare(world: CoworkWorld, load: Load, log: (line: string) => void = () => {}, withinMs = WITHIN_MS): Promise<Comparison> {
  const from = performance.now()
  // what was taken until now has to be right then
  const until = Date.now()
  for (let look = 1; ; look++) {
    const { differences, open, looked } = await differencesNow(world, load, until)
    const passed = performance.now() - from
    if (differences.length === 0 && open.size === 0) return { afterMs: Math.round(passed), differences, looked }
    if (passed > withinMs) return { afterMs: null, differences: [...differences, ...[...open].map(([what, count]): Difference => ({ kind: 'hangs', what, count, example: 'still on its way' }))], looked }
    if (look % 30 === 0) log(`not yet the same: ${[...open].map(([what, count]) => `${count} open: ${what}`).concat(differences.map(one => `${one.count} ${one.kind}: ${one.what} (${one.example})`)).join('; ')}`)
    await Bun.sleep(1_000)
  }
}
