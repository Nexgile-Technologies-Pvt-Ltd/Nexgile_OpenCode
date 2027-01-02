/** CTL-3: the rights of the people of a workspace, as the heartbeat's answers say them. */
import { describe, expect, it } from 'bun:test'
import { RUNNER_DONE_FOR_MAX, RunnerDoneFor } from '@nexgile/platform-client/internal'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'
import { createWorkspacePeople, peopleAsker, STALE_MS } from '../workspace-people.ts'

const OWNER = '01a00000-0000-7000-8000-000000000001'
const MIA = '01a00000-0000-7000-8000-000000000002'
const EDDIE = '01a00000-0000-7000-8000-000000000003'
const GONE = '01a00000-0000-7000-8000-000000000009'

function made(hasPlatform = true) {
  let at = 1_000_000
  const people = createWorkspacePeople({ hasPlatform, now: () => at })
  return { people, later: (ms: number) => void (at += ms) }
}
const LIST = [{ id: OWNER, isOwner: true as const }, { id: EDDIE }, { id: MIA, rights: ['cowork.threads.start', 'cowork.approve', 'cowork.sources.use'] }]

describe('what the agent may do for somebody', () => {
  it('nothing is asked where one person works without a platform, and where the platform names nobody', () => {
    expect(made(false).people.refusal([MIA], 'merge')).toBeUndefined()
    const { people, later } = made()
    people.onHeartbeat({})
    later(STALE_MS * 10)
    expect(people.refusal([MIA], 'merge')).toBeUndefined()
    expect(people.refusal([], 'merge')).toBeUndefined()
  })

  it('before the first answer nobody knows, so nothing is done', () => {
    expect(made().people.refusal([EDDIE], 'merge')).toMatch(/could not be read/)
    expect([made().people.known(), made(false).people.known()]).toEqual([false, true])
  })

  it('each right by itself: with it, it is done, without it, not', () => {
    const { people } = made()
    people.onHeartbeat({ people: LIST })
    for (const act of ['merge', 'sources', 'sign_ins'] as const) {
      expect(people.refusal([OWNER], act)).toBeUndefined()
      expect(people.refusal([EDDIE], act)).toBeUndefined()
    }
    expect(people.refusal([MIA], 'sources')).toBeUndefined()
    expect(people.refusal([MIA], 'merge')).toMatch(/may not merge/)
    expect(people.refusal([MIA], 'sign_ins')).toMatch(/saved sign-ins/)
  })

  it('of several people all need the right', () => {
    const { people } = made()
    people.onHeartbeat({ people: LIST })
    expect(people.refusal([EDDIE, MIA], 'merge')).toMatch(/may not merge/)
    expect(people.refusal([EDDIE, OWNER], 'merge')).toBeUndefined()
    expect(people.refusal(people.everybody(), 'merge')).toMatch(/may not merge/)
  })

  it('work that nobody known asked for has the rights of whoever the workspace belongs to', () => {
    const { people } = made()
    people.onHeartbeat({ people: LIST })
    expect(people.refusal([], 'merge')).toBeUndefined()
    people.onHeartbeat({ people: [{ id: MIA, isOwner: true, rights: ['cowork.threads.start'] }, { id: EDDIE }] })
    expect(people.refusal([], 'merge')).toMatch(/may not merge/)
    people.onHeartbeat({ people: [{ id: EDDIE }] })
    expect(people.refusal([], 'merge')).toMatch(/any more/)
  })

  it('a right that is taken away counts from the next answer, and so does somebody who left', () => {
    const { people } = made()
    people.onHeartbeat({ people: LIST })
    expect(people.refusal([EDDIE], 'merge')).toBeUndefined()
    people.onHeartbeat({ people: [{ id: OWNER, isOwner: true }, { id: EDDIE, rights: [] }] })
    expect(people.refusal([EDDIE], 'merge')).toMatch(/may not merge/)
    expect(people.refusal([MIA], 'sources')).toMatch(/does not work in this workspace any more/)
    expect(people.refusal([GONE], 'merge')).toMatch(/any more/)
    // and one that is given counts too
    people.onHeartbeat({ people: LIST })
    expect(people.refusal([EDDIE], 'merge')).toBeUndefined()
  })

  it('a platform that is away for a minute stops nobody; after two minutes nobody knows any more, until it answers again', () => {
    const { people, later } = made()
    people.onHeartbeat({ people: LIST })
    later(60_000)
    expect(people.refusal([EDDIE], 'merge')).toBeUndefined()
    later(STALE_MS)
    expect(people.refusal([EDDIE], 'merge')).toMatch(/Try again in a minute/)
    expect(people.known()).toBe(false)
    people.onHeartbeat({ people: LIST })
    expect(people.refusal([EDDIE], 'merge')).toBeUndefined()
  })

  it('a right that this runner does not know is no right that it knows', () => {
    const { people } = made()
    people.onHeartbeat({ people: [{ id: MIA, rights: ['cowork.everything', 'merge', 'cowork.merge '] }] })
    expect(people.refusal([MIA], 'merge')).toMatch(/may not merge/)
  })
})

describe('right before a merge the platform is asked once more (LST-3)', () => {
  type Answer = Awaited<ReturnType<ReturnType<typeof peopleAsker>>>
  const WITHOUT = LIST.map((person) => (person.id === EDDIE ? { ...person, rights: ['cowork.threads.start', 'cowork.sources.use'] } : person))
  function asking(...answers: (Answer | Error | Promise<Answer>)[]) {
    let asked = 0
    const people = createWorkspacePeople({ hasPlatform: true, ask: async () => {
      const answer = answers[Math.min(asked++, answers.length - 1)]!
      if (answer instanceof Error) throw answer
      return answer
    } })
    people.onHeartbeat({ people: LIST })
    return { people, asked: () => asked }
  }

  it('a right that was taken away or given back a second ago holds', async () => {
    const { people } = asking({ people: WITHOUT }, { people: LIST })
    expect(people.refusal([EDDIE], 'merge')).toBeUndefined()
    await people.askNow()
    expect(people.refusal([EDDIE], 'merge')).toMatch(/may not merge/)
    await people.askNow()
    expect(people.refusal([EDDIE], 'merge')).toBeUndefined()
  })

  it('without an answer nothing is merged, and everything else goes on; the next heartbeat ends the doubt', async () => {
    const { people } = asking(new Error('away'))
    await people.askNow()
    expect(people.refusal([OWNER], 'merge')).toMatch(/could not be read/)
    expect(people.refusal([EDDIE], 'sources')).toBeUndefined()
    expect(people.known()).toBe(false)
    people.onHeartbeat({ people: LIST })
    expect([people.known(), people.refusal([OWNER], 'merge')]).toEqual([true, undefined])
  })

  it('an organisation without roles of its own merges while the platform is away, as before', async () => {
    const { people } = asking(new Error('away'))
    people.onHeartbeat({})
    await people.askNow()
    expect(people.refusal([EDDIE], 'merge')).toBeUndefined()
  })

  it('its first role of its own holds for a merge at once', async () => {
    const { people } = asking({ people: WITHOUT })
    people.onHeartbeat({})
    await people.askNow()
    expect(people.refusal([EDDIE], 'merge')).toMatch(/may not merge/)
  })

  it('many merges at once ask together, and none is content with an answer to a question from before it', async () => {
    let answer!: (one: Answer) => void
    const { people, asked } = asking(new Promise<Answer>((resolve) => { answer = resolve }), { people: WITHOUT })
    const first = Promise.all([people.askNow(), people.askNow()])
    await Bun.sleep(1)
    expect(asked()).toBe(1)
    const later = Promise.all([people.askNow(), people.askNow(), people.askNow()])
    await Bun.sleep(1)
    expect(asked()).toBe(1)
    answer({ people: LIST })
    await first
    await later
    expect(asked()).toBe(2)
    expect(people.refusal([EDDIE], 'merge')).toMatch(/may not merge/)
  })

  it('a platform from before this answer: what the heartbeat said holds', async () => {
    const api = (status: number) => ({ call: async () => { throw new PlatformApiError('people', status, undefined, 'no') } }) as unknown as PlatformApi
    expect(await peopleAsker(api(404), () => 'token')()).toBeNull()
    await expect(peopleAsker(api(503), () => 'token')()).rejects.toThrow('no')
    const { people } = asking(null)
    await people.askNow()
    expect([people.refusal([EDDIE], 'merge'), people.known()]).toEqual([undefined, true])
  })

  it('somebody who came after the list was written is asked about when they open the workspace, and nothing is refused to them before', async () => {
    const SAM = '01a00000-0000-7000-8000-000000000004'
    const { people, asked } = asking({ people: [...LIST, { id: SAM }] })
    expect([people.isNew([EDDIE, OWNER]), people.isNew([EDDIE, SAM])]).toEqual([false, true])
    people.cameIn(EDDIE)
    expect(asked()).toBe(0)
    people.cameIn(SAM)
    people.cameIn(SAM)
    await people.askNow([SAM])
    expect([asked(), people.isNew([SAM]), people.refusal([SAM], 'sources')]).toEqual([1, false, undefined])
    people.cameIn(SAM)
    expect(asked()).toBe(1)
    // where everybody who works here has every right there is no list, so nobody is missing from it
    people.onHeartbeat({})
    expect(people.isNew([SAM])).toBe(false)
  })

  it('whoever is not on the list has left when the platform says it again, and not while it does not answer', async () => {
    const { people } = asking(new Error('away'), { people: LIST })
    await people.askNow([GONE])
    expect(people.refusal([GONE], 'sources')).toMatch(/could not be read/)
    await people.askNow([GONE])
    expect([people.isNew([GONE]), people.refusal([GONE], 'sources')]).toEqual([true, expect.stringMatching(/does not work in this workspace any more/)])
  })

  it('nobody is asked where one person works without a platform', async () => {
    const people = createWorkspacePeople({ hasPlatform: false, ask: () => { throw new Error('asked') } })
    await people.askNow()
    expect(people.refusal([MIA], 'merge')).toBeUndefined()
  })
})

describe('somebody who left, where everybody who works here has every right (LST-3)', () => {
  type Ask = NonNullable<Parameters<typeof createWorkspacePeople>[0]['ask']>
  const plain = (ask?: Ask) => createWorkspacePeople({ hasPlatform: true, ...(ask && { ask }) })

  it('nothing is asked of a platform that does not know the question', async () => {
    const asked: unknown[] = []
    const people = plain(async (doneFor) => { asked.push(doneFor); return {} })
    people.onHeartbeat({})
    expect(people.refusal([MIA], 'merge')).toBeUndefined()
    expect(people.doneFor()).toBeUndefined()
    await people.askNow([MIA])
    expect(asked).toEqual([undefined])
    expect(people.refusal([MIA], 'merge')).toBeUndefined()
  })

  it('whoever something was done for is named with the next heartbeat, and nothing is done for them after they left', () => {
    const people = plain()
    people.onHeartbeat({ left: [] })
    expect(people.doneFor()).toEqual([])
    for (const act of ['merge', 'sources', 'sign_ins'] as const) expect(people.refusal([MIA], act)).toBeUndefined()
    expect(people.refusal([EDDIE], 'sources')).toBeUndefined()
    const sent = { doneFor: people.doneFor()! }
    expect(sent.doneFor).toEqual([MIA, EDDIE])
    people.onHeartbeat({ left: [MIA] }, sent)
    for (const act of ['merge', 'sources', 'sign_ins', 'threads', 'commands'] as const) expect(people.refusal([MIA], act)).toMatch(/does not work in this workspace any more/)
    expect(people.refusal([EDDIE, MIA], 'merge')).toMatch(/any more/)
    expect(people.refusal([EDDIE], 'merge')).toBeUndefined()
    // what nobody known asked for is the work of whoever the workspace belongs to, which stops when they leave
    expect(people.refusal([], 'merge')).toBeUndefined()
    expect(people.known()).toBe(true)
  })

  it('right before a merge it is asked about the one who wants it, also when nothing was done for them before', async () => {
    const asked: unknown[] = []
    let gone: string[] = [MIA]
    const people = plain(async (doneFor) => { asked.push(doneFor); return { left: gone } })
    people.onHeartbeat({ left: [] })
    await people.askNow([MIA])
    expect(asked).toEqual([[MIA]])
    expect(people.refusal([MIA], 'merge')).toMatch(/any more/)
    // invited again
    gone = []
    await people.askNow([MIA])
    expect(people.refusal([MIA], 'merge')).toBeUndefined()
  })

  it('an answer about others changes nothing for somebody about whom it was not asked', async () => {
    const people = plain(async () => ({ left: [MIA] }))
    people.onHeartbeat({ left: [] })
    const sentBefore = { doneFor: people.doneFor()! }
    await people.askNow([MIA])
    people.onHeartbeat({ left: [] }, sentBefore)
    expect(people.refusal([MIA], 'merge')).toMatch(/any more/)
  })

  it('while the platform is away the work goes on, and who left stays away', async () => {
    let isAway = false
    const people = plain(async () => { if (isAway) throw new Error('away'); return { left: [MIA] } })
    people.onHeartbeat({ left: [] })
    await people.askNow([MIA])
    isAway = true
    await people.askNow([EDDIE])
    expect([people.refusal([EDDIE], 'merge'), people.refusal([MIA], 'merge')]).toEqual([undefined, expect.stringMatching(/any more/)])
  })

  it('with a list nobody is asked about: it says who works here', () => {
    const people = plain()
    people.onHeartbeat({ left: [] })
    people.refusal([EDDIE], 'merge')
    people.onHeartbeat({ people: LIST })
    expect(people.doneFor()).toBeUndefined()
    people.onHeartbeat({ left: [] })
    expect(people.doneFor()).toEqual([EDDIE])
  })

  it('names at most as many as the platform takes, those of last, each once, and only ids of people', () => {
    const people = plain()
    people.onHeartbeat({ left: [] })
    const ids = Array.from({ length: RUNNER_DONE_FOR_MAX + 5 }, () => crypto.randomUUID())
    for (const id of ids) people.refusal([id], 'sources')
    people.refusal([ids[10]!, 'not-a-person'], 'sources')
    const named = people.doneFor()!
    expect(named).toHaveLength(RUNNER_DONE_FOR_MAX)
    expect([named[0], named.at(-1), new Set(named).size]).toEqual([ids[5], ids[10], RUNNER_DONE_FOR_MAX])
    expect(RunnerDoneFor.safeParse(named).success).toBe(true)
  })
})
