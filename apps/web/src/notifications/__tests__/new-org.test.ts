/** A notification from an organisation that the tab does not know yet: it asks once who the person is now, and alerts after that. */
import { describe, expect, test } from 'bun:test'
import { NewOrgs } from '../new-org'
import type { CenterEvent } from '../stream'
import { item } from './fixtures'

const of = (n: number, orgId: string, fresh = true): CenterEvent => ({ kind: 'notification', item: item(n, { orgId }), fresh })
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

function tab(known: string[]) {
  const said: string[] = []
  const answers: Array<{ resolve: () => void; reject: (e: Error) => void }> = []
  const orgs = new NewOrgs({
    knows: orgId => known.includes(orgId),
    ask: () => new Promise<void>((resolve, reject) => answers.push({ resolve, reject })),
  })
  /** What an alert finds: whether the tab knows the organisation by then. */
  const arrives = (event: CenterEvent, name: string, orgId?: string) => orgs.whenKnown(event, () => void said.push(orgId === undefined ? name : `${name} ${known.includes(orgId) ? 'named' : 'unnamed'}`))
  return { known, said, answers, arrives }
}

describe('a notification from a new organisation', () => {
  test('waits for the name, and those that come together ask once, in their order', async () => {
    const t = tab(['acme'])
    t.arrives(of(1, 'globex'), 'joined', 'globex')
    t.arrives(of(2, 'globex'), 'role', 'globex')
    // one of an organisation that the tab knows does not wait for them
    t.arrives(of(3, 'acme'), 'comment', 'acme')
    expect(t.said).toEqual(['comment named'])
    expect(t.answers).toHaveLength(1)
    t.known.push('globex')
    t.answers[0]!.resolve()
    await settled()
    expect(t.said).toEqual(['comment named', 'joined named', 'role named'])
    t.arrives(of(4, 'globex'), 'later', 'globex')
    expect(t.said.at(-1)).toBe('later named')
    expect(t.answers).toHaveLength(1)
  })

  test('is said without the name when nobody answers, and the next one asks again', async () => {
    const t = tab([])
    t.arrives(of(1, 'globex'), 'joined', 'globex')
    t.answers[0]!.reject(new Error('offline'))
    await settled()
    expect(t.said).toEqual(['joined unnamed'])
    t.arrives(of(2, 'globex'), 'role', 'globex')
    expect(t.answers).toHaveLength(2)
    t.known.push('globex')
    t.answers[1]!.resolve()
    await settled()
    expect(t.said).toEqual(['joined unnamed', 'role named'])
  })

  test('nothing is asked for one that was seen before, and for the other events', () => {
    const t = tab([])
    t.arrives(of(2, 'globex', false), 'seen')
    t.arrives({ kind: 'unread', count: 3 }, 'unread')
    t.arrives({ kind: 'me' }, 'me')
    expect(t.said).toEqual(['seen', 'unread', 'me'])
    expect(t.answers).toHaveLength(0)
  })
})
