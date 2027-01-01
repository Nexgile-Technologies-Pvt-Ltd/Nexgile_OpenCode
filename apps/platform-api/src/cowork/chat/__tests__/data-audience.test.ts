/** USE-4 (#2468): who reads along, where the list of a chat program and what stands here say different things. What the people of a real channel get is in data-*.integration.ts. */
import { describe, expect, test } from 'bun:test'
import type { Channel } from '@nexgile/agent-runtime/chat'
import type { OrgTx } from '@nexgile/db'
import { type Audience, audienceOf } from '../data/audience.ts'

const [MIA, EDDIE, ADAM] = ['01a2cff0-0e42-7729-948c-000000000001', '01a2cff0-0e42-7729-948c-000000000002', '01a2cff0-0e42-7729-948c-000000000003'] as const
type Row = { outsideId: string; name: string; stranger: string | null; userId: string | null; isMember: boolean }
const row = (outsideId: string, userId: string | null, over: Partial<Row> = {}): Row => ({ outsideId, name: outsideId, stranger: null, userId, isMember: true, ...over })
type Asked = Partial<{ people: Array<{ id: string; stranger?: string }> | null; isMore: boolean; isShared: boolean; rows: Row[]; asker: string; room: Partial<{ isShared: boolean; showsData: boolean }>; channel: Partial<Channel> }>

async function of({ people = [{ id: 'mia' }, { id: 'eddie' }], isMore = false, isShared = false, rows = [row('mia', MIA), row('eddie', EDDIE)], asker = MIA, room = {}, channel = {} }: Asked): Promise<{ said: Audience; looked: string[] }> {
  const looked: string[] = []
  const program = {
    lookAtRoom: async () => { looked.push('room'); return { name: 'sales', isShared } },
    peopleIn: async () => { looked.push('people'); return people === null ? null : { people, isMore } },
    personIn: async (_: string, id: string) => ({ id, name: `${id} there`, ...(people?.find((one) => one.id === id)?.stranger && { stranger: people.find((one) => one.id === id)!.stranger }) }),
    ...channel,
  } as unknown as Channel
  const tx = { orgId: 'org', fragment: () => ({}), named: () => () => Promise.resolve(rows) } as unknown as OrgTx
  return { said: await audienceOf((_, work) => work(tx), program, { outsideId: 'C1', programId: 'p', isShared: false, showsData: true, ...room } as never, asker), looked }
}
const why = async (asked: Asked): Promise<string> => { const { said } = await of(asked); return said.isAll ? 'all' : said.why }

describe('who reads a channel', () => {
  test('everybody is a member with an account here: each of them counts once, in the same order each time', async () => {
    expect((await of({})).said).toEqual({ isAll: true, readers: [MIA, EDDIE] })
    expect((await of({ people: [{ id: 'eddie' }, { id: 'mia' }, { id: 'mia-at-home' }], rows: [row('eddie', EDDIE), row('mia-at-home', MIA), row('mia', MIA)] })).said).toEqual({ isAll: true, readers: [MIA, EDDIE] })
  })

  test('somebody whose account is linked and who is a guest there by now is a guest, and so is an other company and a program', async () => {
    for (const stranger of ['guest', 'other_company', 'bot']) {
      expect((await of({ people: [{ id: 'mia' }, { id: 'eddie', stranger }] })).said).toEqual({ isAll: false, why: stranger as 'guest', whose: 'eddie there' })
      // the other way round: what was heard of them before counts too
      expect(await why({ rows: [row('mia', MIA), row('eddie', EDDIE, { stranger })] })).toBe(stranger)
    }
  })

  test('a channel that another company may come into shows nothing, also while nobody of them is there yet', async () => {
    expect(await why({ isShared: true })).toBe('other_company')
    const known = await of({ room: { isShared: true } })
    expect([known.said, known.looked]).toEqual([{ isAll: false, why: 'other_company' }, []])
  })

  test('somebody nobody knows here, without a person, or without a membership keeps it out', async () => {
    expect(await why({ rows: [row('mia', MIA)] })).toBe('not_linked')
    expect(await why({ rows: [row('mia', MIA), row('eddie', null)] })).toBe('not_linked')
    expect(await why({ rows: [row('mia', MIA), row('eddie', EDDIE, { isMember: false })] })).toBe('no_member')
  })

  test('a list that is not there, empty, too long, or without whoever asked says nothing about who reads', async () => {
    expect([await why({ people: null }), await why({ people: [] }), await why({ isMore: true }), await why({ asker: ADAM })]).toEqual(['unknown', 'unknown', 'too_many', 'unknown'])
    expect(await why({ channel: { peopleIn: undefined } })).toBe('unknown')
    // the program is not asked where the settings show no numbers
    const off = await of({ room: { showsData: false } })
    expect([off.said, off.looked]).toEqual([{ isAll: false, why: 'room' }, []])
  })

  test('a name that the program does not say is not made up, and a program that fails is no permission', async () => {
    expect((await of({ people: [{ id: 'mia' }, { id: 'eddie', stranger: 'guest' }], channel: { personIn: () => Promise.reject(new Error('away')) } })).said).toEqual({ isAll: false, why: 'guest' })
    await expect(of({ channel: { peopleIn: () => Promise.reject(new Error('away')) } })).rejects.toThrow('away')
  })
})
