/**
 * SWI-3 (#2273): a week of meetings at one of the made-up places, looked at every five minutes, while the place fails at random and the service
 * is killed now and then (`arriving-meetings-week-<place>.integration.ts`): 2,016 looks. Afterwards every meeting that has a transcript is here
 * once and whole, and nothing else is.
 *
 * - **The place.** A transcript is there 2 to 40 minutes after the end, sometimes in two parts, sometimes never. Meetings are moved. Answers are
 *   errors, are cut off in the middle, are pages of a web site, or ask for time in seconds or with a date. An access ends early, and for two days nobody answers.
 * - **The service.** It dies before something is stored, or while it is: the look is found again, as after `kill -9`.
 *
 * What happens is drawn from one number, which stands in the line at the end: `MEETINGS_WEEK_SEED=…` plays a week once more.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { MeetingConnectionKind } from '@nexgile/platform-client'
import type { FakeLine, FakeMeeting } from '../../../../test/fakes/fake-meetings.ts'
import type { SourceFault } from '../../../../test/fakes/source-server.ts'
import { A, type Job, P, w } from '../../__tests__/sync-world.ts'
import { MEETINGS_LOOK_JOB } from '../../queue.ts'
import { lookFor, lookForDue, type LookDeps, type Looked } from '../look.ts'
import { came, CARLA, choose, closeMeetingsWorld, connect, DAY, fakes, HOUR, inbox, look, MINUTE, mine, nothingThere, ok, openMeetingsWorld, PLACES, readings, runDue, server, signedIn, stayHere, syncDue, T } from './meetings-world.ts'

/** Numbers that look like chance and are the same for the same `seed` (mulberry32). */
function drawnFrom(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  return { is: (chance: number) => next() < chance, upTo: (most: number, least = 0) => least + Math.floor(next() * (most - least + 1)), one: <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]! }
}

const HOSTS: Readonly<Record<MeetingConnectionKind, readonly string[]>> = {
  teams_meetings: ['graph.microsoft.com', 'graph.microsoft.com', 'login.microsoftonline.com'],
  zoom_meetings: ['api.zoom.us', 'us02web.zoom.us', 'zoom.us'],
  google_meet: ['www.googleapis.com', 'meet.googleapis.com', 'oauth2.googleapis.com'],
}
const STEP = 5 * MINUTE
const LOOKS = (7 * DAY) / STEP

class Killed extends Error {}
/** The database of a service that dies at its `at`-th transaction, before that is stored or right after it. */
function dyingAt(deps: LookDeps, at: number, isStored: boolean): LookDeps {
  let count = 0
  let isDead = false
  const withOrg: LookDeps['db']['withOrg'] = async (orgId, work, options) => {
    if (isDead) throw new Killed()
    if (++count < at) return deps.db.withOrg(orgId, work, options)
    isDead = true
    const done = await deps.db.withOrg(orgId, async (tx) => {
      const of = await work(tx)
      if (!isStored) throw new Killed()
      return of
    }, options)
    void done
    throw new Killed()
  }
  const db = new Proxy(deps.db, { get: (of, name) => (name === 'withOrg' ? withOrg : Reflect.get(of, name, of)) })
  return { ...deps, db, connections: { ...deps.connections, db } }
}

type Fate = 'whole' | 'two parts' | 'never' | 'moved' | 'outside'
interface Planned {
  name: string
  fate: Fate
  meeting: FakeMeeting
  /** What was said in each part. */
  said: string[]
}

export function describeWeek(kind: MeetingConnectionKind): void {
  setDefaultTimeout(600_000)
  beforeAll(() => openMeetingsWorld(`kw-${PLACES[kind]}`), 120_000)
  afterAll(closeMeetingsWorld)

  test(`${kind}: ${LOOKS} looks in a week, with random failures: no meeting is lost and none comes twice`, async () => {
    await nothingThere()
    const seed = Number(process.env.MEETINGS_WEEK_SEED ?? 2273)
    const draw = drawnFrom(seed)
    const place = fakes[PLACES[kind]]
    const who = P.editor.email.toLowerCase()
    const connection = await connect(kind)
    expect(await signedIn(P.editor, connection)).toBe('ok')
    ok(await choose(P.editor, { kind: 'words', connectionId: connection.id, words: 'weekly', isPrivate: kind === 'zoom_meetings', everyoneKnows: true, outsideKnow: false }), 201)

    const begins = w.clock.now
    const planned: Planned[] = []
    const events: Array<{ at: number; does(): void }> = []
    // Zoom lists what was recorded: a meeting that nobody recorded, or that was moved, is not there at all
    const fates: Fate[] = kind === 'zoom_meetings' ? ['whole', 'whole', 'whole', 'two parts', 'outside'] : ['whole', 'whole', 'whole', 'two parts', 'never', 'moved', 'outside']
    for (let i = 0; i < 70; i++) {
      const fate = fates[i % fates.length]!
      const name = `Weekly ${i + 1}`
      const minutes = draw.one([5, 15, 30, 45, 60, 90])
      const at = begins + draw.upTo((6 * DAY + 20 * HOUR) / MINUTE, 10) * MINUTE + draw.upTo(59) * 1000
      const meet = () => place.meet({ name, by: T.editor, with: fate === 'outside' ? [CARLA] : [T.mia], at: new Date(at), minutes, series: undefined })
      const words = (part: number) => `Meeting ${i + 1} decided part ${part} of number ${draw.upTo(1e9)}.`
      const one: Planned = { name, fate, meeting: null as never, said: [] }
      const linesOf = (text: string): FakeLine[] => [{ speaker: 'Eddie Editor', at: 3, text: 'Shall we begin?' }, { speaker: 'Mia Member', at: 9, text }]
      const write = (from: number, afterMinutes: number) => {
        const text = words(one.said.length + 1)
        one.said.push(text)
        place.write(one.meeting, linesOf(text), { from, readyAt: new Date(one.meeting.endedAt.getTime() + afterMinutes * MINUTE) })
      }
      const takesPlace = () => {
        if (fate === 'never') return
        write(0, draw.upTo(40, 2))
        if (fate === 'two parts') write(Math.floor((minutes * 60) / 2), draw.upTo(40, 2))
      }
      if (kind === 'zoom_meetings') events.push({ at: at + minutes * MINUTE, does: () => void ((one.meeting = meet()), takesPlace()) })
      else {
        one.meeting = meet()
        // some a while before, and some after they were to begin
        const later = draw.upTo(20, 1) * HOUR
        const known = fate === 'moved' ? at + draw.upTo(minutes + 60, -60) * MINUTE : null
        if (known !== null) {
          events.push({
            at: known,
            does() {
              one.meeting.startedAt = new Date(one.meeting.startedAt.getTime() + later)
              one.meeting.endedAt = new Date(one.meeting.endedAt.getTime() + later)
            },
          })
        }
        events.push({ at: (known === null ? at : at + later) + minutes * MINUTE, does: takesPlace })
      }
      planned.push(one)
    }
    events.sort((a, b) => a.at - b.at)

    const awayFrom = begins + 3 * DAY
    const back = awayFrom + 2 * DAY
    const counts = { looks: 0, killed: 0, faults: 0, signedOut: 0 }
    const results: Record<string, number> = {}
    const faultOf = (): SourceFault => {
      const [seconds, isDate] = [draw.upTo(1500, 5), draw.is(0.5)]
      const retryAfter = isDate ? new Date(w.clock.now + seconds * 1000).toUTCString() : seconds
      return draw.one<SourceFault>([
        { kind: 'status', status: draw.one([500, 502, 503, 504]) },
        { kind: 'status', status: 503, retryAfter },
        { kind: 'status', status: 429, retryAfter },
        { kind: 'status', status: 200, headers: { 'content-type': 'text/html' }, body: '<html><title>Back soon</title></html>' },
        { kind: 'cut' },
        { kind: 'cut', afterBytes: draw.upTo(200) },
      ])
    }

    async function looks(isCalm: boolean): Promise<void> {
      await lookForDue(look)
      const jobs = (await w.t.admin`select id, org_id, payload from jobs where kind = ${MEETINGS_LOOK_JOB} and status = 'queued' and org_id = ${A} and run_at <= ${new Date(w.clock.now)}`) as Array<Job & { payload: { connectionId: string; userId: string } }>
      for (const job of jobs) {
        counts.looks++
        const dies = !isCalm && draw.is(0.06)
        const deps = dies ? dyingAt(look, draw.upTo(9, 1), draw.is(0.5)) : look
        const ended: Looked | null = await lookFor(deps, { orgId: A, ...job.payload }, new AbortController().signal).catch((err: unknown) => {
          if (err instanceof Killed) return null
          throw err
        })
        if (ended === null) {
          counts.killed++
          // it takes this long until another one starts; whoever died while it renewed an access holds that for 15 seconds
          w.clock.now += 20_000
        } else results[ended.result] = (results[ended.result] ?? 0) + 1
        await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
        if (ended?.result !== 'signed_out') continue
        counts.signedOut++
        // whoever reads the message signs in again
        server.clearFaults()
        if (isAway()) server.fail({ times: Infinity }, { kind: 'status', status: 503 })
        else expect(await signedIn(P.editor, connection)).toBe('ok')
      }
    }
    const isAway = () => w.clock.now >= awayFrom && w.clock.now < back
    let isDown = false
    const step = async (i: number, isCalm: boolean) => {
      w.clock.now += STEP
      while (events[0] && events[0].at <= w.clock.now) events.shift()!.does()
      if (isAway() !== isDown) {
        isDown = isAway()
        server.clearFaults()
        if (isDown) server.fail({ times: Infinity }, { kind: 'status', status: 503 })
      }
      if (!isDown && !isCalm) {
        if (i % 9 === 0) server.clearFaults()
        if (draw.is(0.3)) {
          counts.faults++
          server.fail({ host: draw.one(HOSTS[kind]), skip: draw.upTo(4), times: draw.upTo(8, 1) }, faultOf())
        }
        if (draw.is(0.02)) place.signIn.endAccess(who)
      }
      await looks(isCalm)
      if (i % 3 === 0) {
        await syncDue()
        await runDue('files', { isAgain: true })
      }
      if (i % 280 === 0) await stayHere()
    }
    for (let i = 1; i <= LOOKS; i++) await step(i, false)
    server.clearFaults()
    // whoever was signed out while nobody answered
    if ((await mine(P.editor)).places[0]!.signIn !== 'done') expect(await signedIn(P.editor, connection)).toBe('ok')
    for (let i = 1; i <= 36; i++) await step(i, true)
    w.clock.now += 26 * HOUR
    await stayHere()
    for (let i = 1; i <= 24; i++) await step(i, true)

    const files: Array<{ id: string; text: string }> = kind === 'zoom_meetings' ? await ownFiles() : await came()
    const rows = (await w.t.admin`select name, state, reason, started_at as "startedAt" from meeting_arrivals where org_id = ${A} order by name`) as Array<{ name: string; state: string; reason: string | null; startedAt: Date }>
    const wrong: string[] = []
    for (const { name, fate, said, meeting } of planned) {
      const [of, text] = [rows.filter((r) => r.name === name), files.filter((f) => said.some((s) => f.text.includes(s)))]
      const states = of.map((r) => `${r.state}${r.reason ? `/${r.reason}` : ''}`).join()
      const isRight =
        fate === 'never' ? states === 'none' && text.length === 0
        : fate === 'outside' ? states === 'outside' && text.length === 0
        : states === 'taken' && text.length === 1 && said.every((s) => text[0]!.text.split(s).length === 2) && Math.abs(of[0]!.startedAt.getTime() - meeting.startedAt.getTime()) < 1000
      if (!isRight) wrong.push(`${name}, ${fate}: ${states || 'not found'}, ${text.length} files with ${said.filter((s) => text.some((f) => f.text.includes(s))).length} of ${said.length} parts`)
    }
    console.log(`[swi-3] ${kind}: ${counts.looks} looks in ${LOOKS} steps, ${counts.faults} failures ordered, ${counts.killed} times killed, ${counts.signedOut} times signed out, ${JSON.stringify(results)}; ${planned.length} meetings, ${files.length} files, ${wrong.length} wrong; seed ${seed}`)
    expect(wrong).toEqual([])
    const taken = planned.filter((p) => p.fate !== 'never' && p.fate !== 'outside').length
    expect(files).toHaveLength(taken)
    expect(rows).toHaveLength(planned.length)
    // an agent reads each file of the project; asked twice, because the service died after the first time, it finds that begun (the test of `readArrived`)
    expect([...new Set(readings.map((r) => r.fileId))].sort()).toEqual(kind === 'zoom_meetings' ? [] : files.map((f) => f.id).sort())
    // and each message was sent once
    const told = (await inbox(P.editor)).map((n) => n.type)
    expect(told.filter((t) => t === 'specs.meeting.waits')).toHaveLength(planned.filter((p) => p.fate === 'outside').length)
    expect(told.filter((t) => t === 'specs.meeting.sign_in')).toHaveLength(counts.signedOut)
    expect(counts.looks + (results.busy ?? 0)).toBeGreaterThan(LOOKS / 2)
  })
}

/** What the editor kept for themselves: it has no source. */
const ownFiles = async () =>
  (await w.t.admin`
    select k.id, coalesce((select string_agg(ch.text, E'\n' order by ch.ordinal) from knowledge_chunks ch where ch.file_id = k.id and ch.version = k.current_version), '') as text
    from knowledge_files k where k.org_id = ${A} and k.status <> 'deleted' and k.source_id is null and k.created_by = ${P.editor.userId}`) as Array<{ id: string; text: string }>
