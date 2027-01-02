/** CTL-3: the rights of the people of a workspace, as the heartbeat's answers say them. */
import { describe, expect, it } from 'bun:test'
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

  it('nobody is asked where one person works without a platform', async () => {
    const people = createWorkspacePeople({ hasPlatform: false, ask: () => { throw new Error('asked') } })
    await people.askNow()
    expect(people.refusal([MIA], 'merge')).toBeUndefined()
  })
})
