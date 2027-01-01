/** What waits in the tab for the person whose sign-in ended (`kept-typing.ts`). The fields of a page are in e2e/specs/specs-sign-in-ends.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { COMMENT_DRAFT_PREFIX, KEPT_TYPING_PREFIX, STUDIO_UNSENT_PREFIX } from '../../security/clear-browser-data'
import { keepClosed } from '../closed-typing'
import { hasKeptTyping, keepAlso, keepTyping, ownWords, PAGES, readKeptTyping, returnComments, STUDIO, taken, writeKeptTyping } from '../kept-typing'

function storage(entries: Record<string, string> = {}, refuses = false) {
  const map = new Map(Object.entries(entries))
  return {
    map,
    get length() { return map.size },
    key: (at: number) => [...map.keys()][at] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuses) throw new DOMException('full', 'QuotaExceededError')
      map.set(key, value)
    },
    removeItem: (key: string) => void map.delete(key),
  }
}
const KEPT = { page: '/o/acme/specs/SHOP/items/SHOP-3?panel=item', fields: [{ dialog: '', label: 'Add a comment', text: 'The bank answers on Monday.' }] }

describe('the words', () => {
  test('are read by the person whose they are, and gone when none is left', () => {
    const store = storage()
    writeKeptTyping('olivia', KEPT, store)
    expect(readKeptTyping('olivia', store)).toEqual(KEPT)
    expect(readKeptTyping('eddie', store)).toBeNull()
    expect(hasKeptTyping(store)).toBe(true)
    writeKeptTyping('olivia', { ...KEPT, fields: [] }, store)
    expect(store.map.size).toBe(0)
    expect(hasKeptTyping(store)).toBe(false)
  })

  test('are taken one by one, also when two are the same', () => {
    const twice = { ...KEPT, fields: [KEPT.fields[0]!, { dialog: 'Add an open point', label: 'Question', text: 'How long?' }, KEPT.fields[0]!] }
    const next = taken(twice, KEPT.fields[0]!)
    expect(next?.fields.map(({ label }) => label)).toEqual(['Question', 'Add a comment'])
    expect(taken({ ...KEPT, fields: [KEPT.fields[0]!] }, { ...KEPT.fields[0]! })).toBeNull()
    expect(taken(KEPT, { dialog: 'x', label: 'Add a comment', text: '' })).toEqual(KEPT)
  })

  test('what was on its way waits with the others of its page', () => {
    const store = storage(), sent = { dialog: '', label: 'Message', text: 'And for Spain.' }
    keepAlso('olivia', KEPT.page, sent, store)
    expect(readKeptTyping('olivia', store)).toEqual({ page: KEPT.page, fields: [sent] })
    writeKeptTyping('olivia', KEPT, store)
    keepAlso('olivia', KEPT.page, sent, store)
    expect(readKeptTyping('olivia', store)?.fields).toEqual([...KEPT.fields, sent])
    keepAlso('olivia', '/o/acme/agents/shared/1', sent, store)
    expect(readKeptTyping('olivia', store)).toEqual({ page: '/o/acme/agents/shared/1', fields: [sent] })
  })

  test('the words of a form that closed by itself stand on the card that says so, or beside those that wait already', () => {
    const store = storage(), reason = { dialog: '', label: 'Why is it not a difference?', text: 'The voucher says ninety days.' }
    expect(keepClosed('olivia', '/o/acme/specs/SHOP/differences/4', [reason], store)).toEqual({ page: '/o/acme/specs/SHOP/differences/4', fields: [reason], isClosed: true })
    expect(readKeptTyping('olivia', store)).toMatchObject({ isClosed: true, fields: [reason] })
    expect(taken(readKeptTyping('olivia', store)!, reason)).toBeNull()
    writeKeptTyping('olivia', KEPT, store)
    expect(keepClosed('olivia', '/o/acme/specs/SHOP/differences/4', [reason], store)).toEqual({ ...KEPT, fields: [...KEPT.fields, reason] })
  })

  test('what is not of this page is nothing, and a browser that keeps nothing stops nobody', () => {
    for (const raw of ['{', 'null', '"text"', '{"page":"https://evil.example","fields":[{"dialog":"","label":"","text":"x"}]}', '{"page":"/o/a","fields":[]}', '{"page":"/o/a","fields":[{"dialog":"","text":"x"}]}']) {
      expect(readKeptTyping('olivia', storage({ [`${KEPT_TYPING_PREFIX}olivia`]: raw }))).toBeNull()
    }
    const refuses = storage({ [`${COMMENT_DRAFT_PREFIX}d1.new`]: 'Is this right?' }, true)
    writeKeptTyping('olivia', KEPT, refuses)
    keepTyping('olivia', KEPT.page, refuses)
    expect(refuses.map.size).toBe(1)
    writeKeptTyping('olivia', KEPT, null)
    expect(readKeptTyping('olivia', null)).toBeNull()
    expect(hasKeptTyping(null)).toBe(false)
  })
})

test('words are kept where people write to each other and on the scheduled tasks of a workspace, not where keys are entered', () => {
  const workspace = '/o/acme/agents/w/01a2c9c5-baa7-712f-8961-07a68564ae23'
  for (const page of ['/o/acme/specs/SHOP', '/o/acme/home', '/o/acme/map', '/o/acme/map?tab=ask', '/o/acme/map/sources/crm', '/shared/abc', '/o/acme/agents/security?area=all', '/o/acme/agents/attack-tests?target=01a2c9c5-baa7-712f-8961-07a68564ae23', '/o/acme/agents/pull-requests/01a2c9c5-baa7-712f-8961-07a68564ae23/7', '/o/acme/settings/databases?connection=1', '/o/acme/agents/data', '/o/acme/agents/data/01a2c9c5-baa7-712f-8961-07a68564ae23', '/o/acme/settings/machines', '/o/acme/settings/environments?environment=a', '/o/acme/settings/roles?role=a', '/o/acme/settings/groups?group=a', '/o/acme/settings/usage', '/o/acme/settings/rule-sets', '/account/usage?space=acme', '/o/acme/settings/automatic-review?month=2026-11', '/o/acme/settings/chat-programs', `${workspace}?route=automations%2Fscheduled%2Fautomation%2Fa1b2c3&ws=cloud`, `${workspace}?ws=cloud&route=automations/scheduled`, `${workspace}?route=automations`]) {
    expect([page, PAGES.test(page)]).toEqual([page, true])
  }
  for (const page of ['/o/acme/maps', '/o/acme/settings/members', '/o/acme/settings/git', '/o/acme/settings/automatic-reviews', '/account', '/account/tokens', workspace, `${workspace}?route=settings%2Fsources`, `${workspace}?route=automationsx`, `${workspace}?from=x#route=automations`, `/o/acme/settings?next=/o/acme/agents/w/a?route=automations`]) {
    expect([page, PAGES.test(page)]).toEqual([page, false])
  }
})

describe('in Studio', () => {
  test('words are kept on each of its pages, and on no other by that', () => {
    for (const page of ['/o/acme/studio', '/o/acme/studio?new=1', '/o/acme/studio/agents', '/o/acme/studio/projects/1/map?entry=rule:limit']) expect([page, STUDIO.test(page), PAGES.test(page)]).toEqual([page, true, false])
    for (const page of ['/o/studio/settings/git', '/o/acme/studios', '/studio', '/o/acme/specs/studio']) expect([page, STUDIO.test(page)]).toEqual([page, false])
  })

  test('what a form has kept itself is known by its text, for this person alone', () => {
    const store = storage({
      [`${STUDIO_UNSENT_PREFIX}olivia.finding.note.1`]: '"Please look today."',
      [`${STUDIO_UNSENT_PREFIX}olivia.registry-field.acme`]: '{"about":"field-1 3","form":{"name":"Region","choices":["North","South"],"most":12}}',
      [`${STUDIO_UNSENT_PREFIX}eddie.finding.note.1`]: '"Not hers."',
      'something-else': '"Another."',
    })
    expect([...ownWords('olivia', store)].sort()).toEqual(['12', 'North', 'Please look today.', 'Region', 'South', 'field-1 3'])
    expect(ownWords('adam', store).size).toBe(0)
    expect(ownWords('olivia', storage({ [`${STUDIO_UNSENT_PREFIX}olivia.a`]: '{"half' })).size).toBe(0)
    expect(ownWords('olivia', null).size).toBe(0)
  })
})

describe('the comments that were begun, which know no person', () => {
  const drafts = { [`${COMMENT_DRAFT_PREFIX}d1.new`]: 'Is this right?', [`${COMMENT_DRAFT_PREFIX}d1.t2`]: 'Yes, it is.' }

  test('are put aside for the person, and come back for them alone', () => {
    const store = storage({ ...drafts, other: 'x' })
    keepTyping('olivia', KEPT.page, store)
    // the browser's data is cleared but for what was put aside
    for (const key of [...store.map.keys()]) if (!key.startsWith(KEPT_TYPING_PREFIX)) store.removeItem(key)
    expect(hasKeptTyping(store)).toBe(true)
    returnComments('eddie', store)
    expect([...store.map.keys()].filter((key) => key.startsWith(COMMENT_DRAFT_PREFIX))).toEqual([])
    returnComments('olivia', store)
    expect(Object.fromEntries(store.map)).toEqual(drafts)
  })

  test('never write over words that are newer, and nothing but comments comes back', () => {
    const store = storage({ [`${COMMENT_DRAFT_PREFIX}d1.new`]: 'Newer', [`${KEPT_TYPING_PREFIX}olivia.comments`]: JSON.stringify({ ...drafts, 'nexgile.web.other': 'x', [`${COMMENT_DRAFT_PREFIX}d1.t3`]: 4 }) })
    returnComments('olivia', store)
    expect(Object.fromEntries(store.map)).toEqual({ ...drafts, [`${COMMENT_DRAFT_PREFIX}d1.new`]: 'Newer' })
  })
})
