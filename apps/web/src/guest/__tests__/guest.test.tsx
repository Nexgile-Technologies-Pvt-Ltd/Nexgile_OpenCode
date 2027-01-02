/**
 * SGN-2.2: a guest's own pages without a browser: their addresses, which organisations have the person as a guest, the
 * list in two parts, the approval panel in each of its states, the words of a refused invitation and approval, where a
 * notification leads, and what the invitation page keeps through the sign-in.
 */
import { describe, expect, test } from 'bun:test'
import { GuestDocument, GuestDocumentDetail, PlatformApiError, type GuestApprovalState, type PlatformClient, type PlatformErrorCode } from '@nexgile/platform-client'
import { shellRouteOf } from './route-of'
import { isGuestsPage, projectKeyOfPath } from '../../shell/OrgRoute'
import { guestSlugHere } from '../../shell/product-area'
import type { SessionSnapshot } from '../../shell/session'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { DocumentList, GuestHomePage, ProjectList } from '../GuestHomePage'
import { guestProblemKey, SharedAlready, takeGuestToken } from '../GuestInvitePage'
import { commentStoreFor } from '../../specs/comments/store'
import { GuestSigning, sendBackAsGuest, sendBackKeys } from '../GuestSigning'
import { blockedKey, guestApprovalProblem, guestInviteRefusal, guestInviteTitleKey, lastDay, LIST_STATE_KEYS, nameOfDocument, splitDocuments } from '../model'
import { guestItemLink, guestNotificationLink } from '../notification-link'
import { GuestOrgsStore, type GuestOrg } from '../orgs'
import { GUEST_INVITE_PATH, guestChangePath, guestDocumentPath, guestHomePath, guestQuestionsPath, guestSlugOfPath, isGuestDocumentId, memberQuestionsPath } from '../paths'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-23T10:00:00.000Z'
const ACME: GuestOrg = { orgId: id(1), slug: 'acme', name: 'Acme' }
const GLOBEX: GuestOrg = { orgId: id(2), slug: 'globex', name: 'Globex' }

const item = (n: number, extra: Partial<GuestDocument> = {}): GuestDocument =>
  GuestDocument.parse({ documentId: id(n), title: 'Requirements', kind: 'requirements', name: null, specId: id(90), specTitle: 'Billing', role: 'viewer', endsOn: '2027-03-23', updatedAt: AT, approval: null, underId: null, written: true, ...extra })

type Signing = NonNullable<GuestDocumentDetail['signing']>
const detail = (signing: Partial<Signing> | null = {}): GuestDocumentDetail =>
  GuestDocumentDetail.parse({
    ...item(3, { role: 'approver', approval: signing?.state ?? 'turn' }),
    projectId: id(80),
    lock: 'none',
    allowed: ['document.read', 'document.comment'],
    around: { above: [], beside: [], below: [] },
    links: [],
    signing: signing && { phase: 'requirements', state: 'turn', revision: 4, contracts: [], steps: [], waitingFor: [], maySendBack: false, mayWithdraw: false, approvals: [], count: 0, required: 1, blockedBy: { comments: 0, suggestions: 0, openPoints: 0 }, ...signing },
  })
const panel = (signing: Partial<Signing> | null = {}) => render(<GuestSigning orgId={ACME.orgId} orgSlug="acme" doc={detail(signing)} onChanged={() => undefined} onReload={async () => undefined} />)

describe('addresses', () => {
  test('outside /o/…, and each is a route of the shell', () => {
    expect([guestHomePath('acme'), guestDocumentPath('acme', id(3)), guestDocumentPath('acme', id(3), 'th 1')]).toEqual(['/shared/acme', `/shared/acme/${id(3)}`, `/shared/acme/${id(3)}?thread=th%201`])
    expect(guestChangePath('acme', id(4))).toBe(`/shared/acme/changes/${id(4)}`)
    expect([guestQuestionsPath('a b', id(5)), memberQuestionsPath('a b', id(5))]).toEqual([`/shared/a%20b/questions/${id(5)}`, `/answer/a%20b/${id(5)}`])
    expect([guestQuestionsPath('acme', id(5)), memberQuestionsPath('acme', id(5))].map(shellRouteOf)).toEqual(['guestQuestions', 'answerQuestions'])
    expect([guestQuestionsPath('acme', id(5)), memberQuestionsPath('acme', id(5))].map(guestSlugOfPath)).toEqual(['acme', null])
    expect([GUEST_INVITE_PATH, guestHomePath('acme'), guestDocumentPath('acme', id(3)), guestChangePath('acme', id(4))].map(shellRouteOf)).toEqual(['guestInvite', 'guestHome', 'guestDocument', 'guestChangeRequest'])
  })

  test('the organisation of a guest page; none for any other page or a broken address', () => {
    expect(['/shared/acme', '/shared/acme/', `/shared/acme/${id(3)}`, `/shared/acme/changes/${id(4)}`, '/shared/a%20b', '/shared/%E0%A4%A', '/o/acme/specs', '/shared', '/shared/a/b/c'].map(guestSlugOfPath)).toEqual(['acme', 'acme', 'acme', 'acme', 'a b', null, null, null, null])
    expect([id(3), id(3).toUpperCase(), 'settings', `${id(3)}x`, '../../etc'].map(isGuestDocumentId)).toEqual([true, true, false, false, false])
  })
})

describe('where a guest is, and what an invitation is for', () => {
  test('on a page of an organisation they are no member of, that organisation may be the one they are a guest of', () => {
    const mine = [{ slug: 'own' }]
    expect(['/shared/acme', '/shared/own', '/o/acme/specs/SHOP', '/o/own/specs', '/account', '/o/%E0%A4%A/specs'].map(path => guestSlugHere(path, mine))).toEqual(['acme', 'own', 'acme', null, null, null])
  })

  test('the page of an invitation names a document, several, a part or a project, and none before it knows', () => {
    const titles = [null, { titles: ['Payments'] }, { titles: ['Design', 'Tasks'] }, { titles: ['Checkout'], withArea: true as const }, { titles: ['Checkout', 'Refunds'], withArea: true as const }, { wholeProject: true as const }]
    expect(titles.map(guestInviteTitleKey).map(key => en(key))).toEqual([
      'Something was shared with you', 'A document was shared with you', 'Documents were shared with you', 'Part of a project was shared with you', 'Part of a project was shared with you', 'A project was shared with you',
    ])
  })
})

describe('GuestOrgsStore', () => {
  const session = (userId: string | null) => {
    let snapshot = { session: userId ? { user: { id: userId } } : null } as unknown as SessionSnapshot
    const listeners = new Set<() => void>()
    return {
      snapshot: () => snapshot,
      subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
      become: (next: string | null) => {
        snapshot = { session: next ? { user: { id: next } } : null } as unknown as SessionSnapshot
        for (const listener of listeners) listener()
      },
    }
  }
  const client = (answers: Array<GuestOrg[] | Error | Promise<{ items: GuestOrg[] }>>) => {
    const calls: string[] = []
    const call = async (route: string) => {
      calls.push(route)
      const next = answers.shift() ?? []
      if (next instanceof Error) throw next
      return Array.isArray(next) ? { items: next } : next
    }
    return { calls, client: { call } as unknown as Pick<PlatformClient, 'call'> }
  }

  test('asked once however many ask; read again on demand; found by address and id', async () => {
    const { calls, client: c } = client([[ACME], [ACME, GLOBEX]])
    const store = new GuestOrgsStore(c, session('ann'))
    expect(store.snapshot().status).toBe('unknown')
    await Promise.all([store.load(), store.load(), store.load()])
    await store.load()
    expect({ calls, items: store.snapshot().items }).toEqual({ calls: ['guest.orgs'], items: [ACME] })
    expect(store.bySlug('globex')).toBeUndefined()
    await store.refresh()
    expect([store.bySlug('globex'), store.byId(ACME.orgId)]).toEqual([GLOBEX, ACME])
  })

  test('an invitation that was accepted while the list was on its way is in it: the answer from before is not the last one (#2493)', async () => {
    let answer: (value: { items: GuestOrg[] }) => void = () => {}
    const { calls, client: c } = client([new Promise(resolve => (answer = resolve)), [ACME, GLOBEX]])
    const store = new GuestOrgsStore(c, session('ann'))
    const opened = store.load()
    const accepted = [store.refresh(), store.refresh()]
    expect(calls).toHaveLength(1)
    answer({ items: [ACME] })
    await opened
    await Promise.all(accepted)
    expect(calls).toHaveLength(2)
    expect(store.bySlug('globex')).toEqual(GLOBEX)
  })

  test('a failed read keeps what the tab knew and is tried again by the next one who asks', async () => {
    const { calls, client: c } = client([new Error('offline'), [ACME], new Error('offline')])
    const store = new GuestOrgsStore(c, session('ann'))
    expect((await store.load()).status).toBe('error')
    expect((await store.load()).items).toEqual([ACME])
    expect(await store.refresh()).toMatchObject({ status: 'error', items: [ACME] })
    expect(calls).toHaveLength(3)
  })

  test("a sign-out forgets it, and an answer that comes for the person before is not the next one's", async () => {
    let answer: (value: { items: GuestOrg[] }) => void = () => {}
    const { client: c } = client([[ACME], new Promise(resolve => (answer = resolve)), [GLOBEX]])
    const who = session('ann')
    const store = new GuestOrgsStore(c, who)
    await store.load()
    const late = store.refresh()
    who.become('ben')
    expect(store.snapshot()).toEqual({ status: 'unknown', items: [] })
    const bens = store.load()
    answer({ items: [ACME] })
    await late
    await bens
    expect(store.snapshot().items).toEqual([GLOBEX])
    who.become(null)
    expect(store.snapshot().items).toEqual([])
    expect((await store.refresh()).status).toBe('unknown')
  })
})

describe('the list', () => {
  test('what waits for the guest first: a first approval and one of a changed text; the rest in its order', () => {
    const items = (['given', 'turn', null, 'changed', 'waiting', 'later', 'approved'] as Array<GuestApprovalState | null>).map((approval, n) => item(n + 10, { approval }))
    const { waiting, others } = splitDocuments(items)
    expect([waiting.map(d => d.approval), others.map(d => d.approval)]).toEqual([['turn', 'changed'], ['given', null, 'waiting', 'later', 'approved']])
  })

  test('a document whose system was switched off asks for nothing, and stands apart with the others of that kind', () => {
    const items = [item(10, { approval: 'turn', role: 'approver' }), item(11, { switchedOffOn: '2026-12-01' }), item(12), item(13, { switchedOffOn: '2026-11-01' })]
    const { waiting, others, resting } = splitDocuments(items)
    expect([waiting, others, resting].map(list => list.map(d => d.documentId))).toEqual([[id(10)], [id(12)], [id(11), id(13)]])
  })

  test('a project whose system was switched off says since when, beside the role', () => {
    const shop = { id: id(80), key: 'SHOP', name: 'Shop', role: 'viewer' as const, endsOn: '2027-03-23' }
    const [off, on] = [{ ...shop, switchedOffOn: '2026-12-01' }, shop].map(project => render(<ProjectList org={ACME} items={[project]} />))
    expect(textOf(off!)).toContain('Switched off on Dec 1, 2026')
    expect(off).toContain('data-switched-off="2026-12-01"')
    expect(on).not.toContain('data-switched-off')
  })

  test('a row: the link to the document, where its approval stands, the role and the last day; a title is text', () => {
    const html = render(<DocumentList id="x" title="All" org={ACME} items={[item(3, { role: 'approver', approval: 'turn' }), item(4, { specTitle: '<img src=x onerror=alert(1)>', title: 'مرحبا', kind: 'design' })]} />)
    const text = textOf(html)
    expect(html).toContain(`href="/shared/acme/${id(3)}"`)
    expect(text).toContain('Billing: Requirements')
    // the name of a file says nothing to somebody from outside; only a contract is known by its own
    expect(text).not.toContain('.md')
    expect(textOf(render(<DocumentList id="x" title="All" org={ACME} items={[item(5, { kind: 'contract', name: 'orders.openapi.yaml', title: 'Orders' })]} />))).toContain('orders.openapi.yaml')
    expect(text).toContain(en(LIST_STATE_KEYS.turn))
    expect(text).toContain('March 23, 2027')
    expect(html).not.toContain('<img')
    // every link of the list leads to a guest's own page
    expect([...html.matchAll(/href="([^"]+)"/g)].every(match => guestSlugOfPath(match[1]!) === 'acme')).toBe(true)
  })

  test('a question about a document names it as the list does', () => {
    expect(nameOfDocument(item(3))).toBe('Billing: Requirements')
    expect(nameOfDocument(item(3, { specTitle: null, kind: 'product', name: 'shop-on-one-page', title: 'Shop on one page' }))).toBe('Shop on one page')
    expect(nameOfDocument(item(3, { kind: 'contract', name: 'orders.openapi.yaml', title: 'Orders' }))).toBe('orders.openapi.yaml')
    expect(nameOfDocument(item(3, { title: 'x'.repeat(300) })).length).toBeLessThanOrEqual(80)
  })

  test("a last day is that day in every zone west of Greenwich, in the person's language", () => {
    expect([lastDay('2027-03-23', 'en'), lastDay('2027-03-23', 'de'), lastDay('nonsense', 'en')]).toEqual(['March 23, 2027', '23. März 2027', 'nonsense'])
  })

  test('while the documents are read, the projects stand above the place where they come, so that none moves away under a press', () => {
    const html = render(<GuestHomePage org={{ ...ACME, projects: [{ id: id(80), key: 'SHOP', name: 'Shop', role: 'editor', endsOn: '2027-03-23' }] }} />)
    const [project, reading] = [html.indexOf('data-guest-project="SHOP"'), html.indexOf(en('web.guest.home.loading'))]
    expect(project).toBeGreaterThan(0)
    expect(reading).toBeGreaterThan(project)
  })
})

describe('the approval panel', () => {
  const actions = (html: string) => ['data-guest-approve', 'data-guest-send-back', 'data-guest-withdraw'].filter(name => html.includes(`${name}=`))

  test('nothing for a document that has no approval of theirs; an Approver whom nobody asks about a phase is told so', () => {
    const shown = (extra: Partial<GuestDocument>) => render(<GuestSigning orgId={ACME.orgId} orgSlug="acme" doc={{ ...detail(null), ...extra }} onChanged={() => undefined} onReload={async () => undefined} />)
    expect([shown({ role: 'commenter' }), shown({ role: 'viewer' }), shown({ kind: 'steering' })]).toEqual(['', '', ''])
    expect(textOf(panel(null))).toContain(en('web.guest.signing.notAsked'))
    expect(actions(panel(null))).toEqual([])
  })

  test('each state says where the approval stands; Approve only while it waits for them, the rest as the server allows', () => {
    const states: Array<[Partial<Signing>, string[]]> = [
      [{ state: 'turn' }, ['data-guest-approve']],
      [{ state: 'turn', maySendBack: true }, ['data-guest-approve', 'data-guest-send-back']],
      [{ state: 'changed' }, ['data-guest-approve']],
      [{ state: 'waiting', waitingFor: ['Product', 'Legal'] }, []],
      [{ state: 'given', mayWithdraw: true }, ['data-guest-withdraw']],
      [{ state: 'approved' }, []],
      [{ state: 'later' }, []],
    ]
    for (const [signing, buttons] of states) {
      const html = panel(signing)
      expect({ state: signing.state, buttons: actions(html) }).toEqual({ state: signing.state, buttons })
      expect(html).toContain(`data-guest-signing="${signing.state}"`)
    }
    expect(textOf(panel({ state: 'waiting', waitingFor: ['Product', 'Legal'] }))).toContain('Product, Legal')
    // who sent it back reads that it was, and that nothing is asked of them until the text is ready again
    const back = textOf(panel({ state: 'turn', maySendBack: true, sentBackAt: AT }))
    expect(back).toContain('This document was sent back on ')
    expect(back).not.toContain(en('web.guest.signing.turn'))
    expect(textOf(panel({ state: 'changed', sentBackAt: AT }))).toContain(en('web.guest.signing.changed'))
    expect(textOf(panel({ state: 'turn', maySendBack: true }))).not.toContain('sent back')
    expect(textOf(panel({ state: 'changed' }))).toContain(en('web.guest.signing.approveAgain'))
  })

  test('sending back says what the policy does to the approvals given before, as members read it', () => {
    const said = (earlierApprovals?: Signing['earlierApprovals']) => sendBackKeys(detail(earlierApprovals ? { earlierApprovals } : {}).signing).map(key => en(key))
    expect([said(), said('withdraw'), said('keep')].map(words => words[1])).toEqual([
      'Approvals given so far count until the text changes. Then their people approve again and see what changed.',
      'The approvals given so far are withdrawn.',
      'Approvals given so far keep counting.',
    ])
    expect(said()[0]).toBe('The people who write the document read your reason and change it.')
  })

  test('the reason of a send-back is in the comments of the open page at once, not with the next look for new ones', async () => {
    const written: { id: string }[] = []
    const client = {
      call: async (route: string, input: { body?: { reason: string } }) => {
        if (route === 'specs.comments.listThreads') return { items: [...written], nextCursor: null }
        written.push({ id: input.body!.reason })
        return detail({ sentBackAt: AT })
      },
    } as unknown as PlatformClient
    const comments = commentStoreFor(client, ACME.orgId, id(3))
    await comments.refresh()
    expect(comments.list()).toEqual([])

    expect((await sendBackAsGuest(client, ACME.orgId, id(3), 'Which receipt?')).signing?.sentBackAt).toBe(AT)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(comments.list().map(thread => thread.id)).toEqual(['Which receipt?'])
  })

  test('who approved so far, a guest with the mail domain, an earlier text said; how many are needed; what is in the way', () => {
    const approvals = [
      { id: id(20), name: 'Gina Customer', guestDomain: 'client.test', stepName: 'Customer', mine: true, outdated: false, at: AT },
      { id: id(21), name: 'Lena Lead', guestDomain: null, standingInFor: { name: 'Kim Away' }, stepName: null, mine: false, outdated: true, at: AT },
      { id: id(22), name: null, guestDomain: null, stepName: null, mine: false, outdated: false, at: AT },
    ]
    const text = textOf(panel({ approvals, count: 2, required: 3, blockedBy: { comments: 2, suggestions: 1, openPoints: 0 } }))
    expect(text).toContain('Gina Customer (Guest, client.test) , Customer')
    // SGN-8: a deputy's approval names both
    expect(text).toContain('Lena Lead for Kim Away')
    expect(text).toContain(en('web.guest.signing.outdated'))
    expect(text).toContain('Someone')
    expect(text).toContain(en('web.guest.signing.count', { done: 2, required: 3 }))
    expect(text).toContain(en('web.guest.signing.blockedByComments', { count: 2 }))
    expect([blockedKey({ comments: 0, suggestions: 1, openPoints: 2 }), blockedKey({ comments: 0, suggestions: 0, openPoints: 0 })]).toEqual(['web.guest.signing.blockedBySuggestions', null])
    // REG-1.3: a guest is told how many questions are open, not which
    expect(textOf(panel({ blockedBy: { comments: 0, suggestions: 0, openPoints: 3 } }))).toContain('3 questions about this spec are still open. They have to be settled before anybody can approve.')
    // TRC-2: and how many sources changed, not which
    expect(blockedKey({ comments: 0, suggestions: 0, openPoints: 0, sources: 2 })).toBe('web.guest.signing.blockedBySources')
    expect(textOf(panel({ blockedBy: { comments: 0, suggestions: 0, openPoints: 0, sources: 2 } }))).toContain('2 sources of this document changed, were withdrawn, or end. Somebody has to check them before anybody can approve.')
    // IMP-1: and that somebody has to look at what the design touches, not at what
    expect([blockedKey({ comments: 0, suggestions: 0, openPoints: 0, impact: true }), blockedKey({ comments: 0, suggestions: 0, openPoints: 0 })]).toEqual(['web.guest.signing.blockedByImpact', null])
    expect(textOf(panel({ blockedBy: { comments: 0, suggestions: 0, openPoints: 0, impact: true } }))).toContain(en('web.guest.signing.blockedByImpact'))
    // and that the members have open comments of their own, after what the guest can see
    expect([blockedKey({ comments: 1, suggestions: 0, openPoints: 0, membersOnly: 2 }), blockedKey({ comments: 0, suggestions: 0, openPoints: 0, membersOnly: 2 })]).toEqual(['web.guest.signing.blockedByComments', 'web.guest.signing.blockedByMembers'])
    expect(textOf(panel({ blockedBy: { comments: 0, suggestions: 0, openPoints: 0, membersOnly: 2 } }))).toContain(en('web.guest.signing.blockedByMembers'))
    // one approval is enough: no count to read
    expect(textOf(panel({ approvals, count: 0, required: 1 }))).not.toContain(en('web.guest.signing.count', { done: 0, required: 1 }))
  })

  test("the API contracts approved with the design are links to the guest's own pages", () => {
    const html = panel({ phase: 'design', contracts: [{ documentId: id(30), name: 'orders.yaml', revision: 2 }] })
    expect(html).toContain(`href="/shared/acme/${id(30)}"`)
    expect(textOf(html)).toContain('orders.yaml')
  })
})

describe('a link that was used', () => {
  test('leads the guest who opens it again to what each organisation shares with them; a name is text', () => {
    const html = render(<SharedAlready orgs={[ACME, { ...GLOBEX, name: '<img src=x onerror=alert(1)>' }]} />)
    expect(textOf(html)).toContain(en('web.guest.invite.sharedAlready'))
    expect([...html.matchAll(/href="([^"]+)"/g)].map(match => match[1])).toEqual([guestHomePath('acme'), guestHomePath('globex')])
    expect(textOf(html)).toContain(en('web.guest.home.link').replace('{{org}}', 'Acme'))
    expect(html).not.toContain('<img')
  })

  test('says nothing more to someone who is nobody\'s guest', () => {
    expect(render(<SharedAlready orgs={[]} />)).toBe('')
  })
})

describe('refusals', () => {
  const refusal = (status: number, code: PlatformErrorCode, details: Record<string, unknown> = {}) => new PlatformApiError({ status, code, message: 'no', details })

  test("an approval's: no name yet, a break nobody of the organisation explained, a newer text, and an access that is over", () => {
    expect(guestApprovalProblem(refusal(409, 'conflict', { reason: 'name_missing' }))).toMatchObject({ key: 'web.guest.signing.nameMissing', nameMissing: true })
    expect(guestApprovalProblem(refusal(409, 'stale_revision', { revision: 9 }))).toMatchObject({ revision: 9 })
    expect(guestApprovalProblem(refusal(409, 'impact_not_looked_at', { count: 3 }))).toEqual({ key: 'web.guest.signing.blockedByImpact' })
    expect(guestApprovalProblem(refusal(404, 'not_found')).gone).toBe(true)
  })

  test("an invitation's: a member goes to the organisation's pages, guests are off or the domain is not allowed; others are every invitation's", () => {
    expect(guestInviteRefusal(refusal(409, 'conflict', { reason: 'already_member', orgId: ACME.orgId }))).toEqual({ kind: 'member', orgId: ACME.orgId })
    expect(guestInviteRefusal(refusal(403, 'guest_not_allowed', { reason: 'domain' }))).toEqual({ kind: 'notAllowed' })
    expect(guestInviteRefusal(refusal(404, 'not_found'))).toBeNull()
    expect([guestProblemKey({ kind: 'notAllowed' }), guestProblemKey({ kind: 'noLongerValid' })]).toEqual(['web.guest.invite.notAllowed', 'web.guest.invite.noLongerValid'])
  })
})

test('a token in the address is a link opened now; without one it is the way back from the sign-in', () => {
  const win = (hash: string) => ({ location: { hash, pathname: GUEST_INVITE_PATH, search: '' }, history: { state: null, replaceState: () => undefined } }) as unknown as Window
  const token = 'A'.repeat(43)
  expect(takeGuestToken(win(`#token=${token}`))).toEqual({ token, back: false })
  expect(takeGuestToken(win(''))).toEqual({ token: null, back: true })
})

test("a guest's notification leads to the document on their own page, a comment's with its thread; anything else to the list", () => {
  const link = (type: string, payload: unknown) => guestNotificationLink({ type, payload } as never, { slug: 'acme' })
  expect(link('specs.review.requested', { documentId: id(3), projectKey: 'NEX', specSlug: 'billing' })).toBe(`/shared/acme/${id(3)}`)
  expect(link('specs.comment.mention', { documentId: id(3), threadId: id(5) })).toBe(`/shared/acme/${id(3)}?thread=${id(5)}`)
  expect(link('specs.comment.mention', { documentId: id(3), threadId: '../x' })).toBe(`/shared/acme/${id(3)}`)
  for (const payload of [null, {}, { documentId: 'javascript:alert(1)' }, { documentId: 7 }]) expect(link('specs.review.requested', payload)).toBe('/shared/acme')
  // SCP-6: questions they were asked
  expect(link('specs.question_set.reminder', { setId: id(5) })).toBe(`/shared/acme/questions/${id(5)}`)
  expect(link('specs.question_set.reminder', { setId: '../x', documentId: id(3) })).toBe('/shared/acme')
  // SCP-3: a change request they are to decide
  expect(link('specs.change_request.waiting', { requestId: id(4), documentId: id(3), projectKey: 'NEX' })).toBe(`/shared/acme/changes/${id(4)}`)
  expect(link('specs.change_request.waiting', { requestId: '../x', documentId: id(3) })).toBe('/shared/acme')
  // SGN-10: a project they got a role on
  expect(link('guest.project_added', { projectId: id(4), projectKey: 'NEX' })).toBe('/o/acme/specs/NEX')
  for (const projectKey of [undefined, 7, '../x', 'nex/../..']) expect(link('guest.project_added', { projectKey })).toBe('/shared/acme')
})

test("with a role on a project (SGN-10) a guest's notification about it leads to its pages, about another project to their own", () => {
  const guest = { slug: 'acme', projects: [{ id: id(4), key: 'NEX', name: 'Nexus', role: 'editor', endsOn: '2027-03-23' }] } as Pick<GuestOrg, 'slug' | 'projects'>
  const link = (type: string, payload: unknown, org = guest) => guestItemLink({ type, payload } as never, org, (_item, o) => `/member/${o.slug}`)
  expect(link('specs.comment.mention', { documentId: id(3), projectKey: 'NEX' })).toBe('/member/acme')
  expect(link('specs.comment.mention', { documentId: id(3), projectKey: 'HUB' })).toBe(`/shared/acme/${id(3)}`)
  expect(link('specs.comment.mention', { documentId: id(3) })).toBe(`/shared/acme/${id(3)}`)
  // without a role on a project nothing changed
  expect(link('specs.comment.mention', { documentId: id(3), projectKey: 'NEX' }, { slug: 'acme' })).toBe(`/shared/acme/${id(3)}`)
  // what is about their access is on their own page, or the project's first one
  expect(link('guest.document_added', { documentId: id(3), projectKey: 'NEX' })).toBe(`/shared/acme/${id(3)}`)
  expect(link('guest.project_added', { projectKey: 'NEX' })).toBe('/o/acme/specs/NEX')
})

test('the project of an address: only its own pages, none of the organisation (SGN-10)', () => {
  for (const path of ['/o/acme/specs/NEX', '/o/acme/specs/nex', '/o/acme/specs/NEX/', '/o/acme/specs/NEX/items/NEX-4']) expect([path, projectKeyOfPath(path)]).toEqual([path, 'NEX'])
  for (const path of ['/o/acme', '/o/acme/specs', '/o/acme/specs/', '/o/acme/settings/members', '/o/acme/specs/N', '/o/acme/specs/NEX%2F..', '/o/acme/agents/NEX', '/shared/acme/NEX']) expect([path, projectKeyOfPath(path)]).toEqual([path, null])
})

test('SGN-10: a guest with a role on a project stays on its pages and on the page that searches it', () => {
  const projects = [{ key: 'NEX' }]
  for (const path of ['/o/acme/specs/NEX', '/o/acme/specs/nex/items/NEX-4', '/o/acme/specs/search', '/o/acme/specs/search/']) expect([path, isGuestsPage(path, projects)]).toEqual([path, true])
  for (const path of ['/o/acme/specs', '/o/acme/specs/OPS', '/o/acme/specs/search/more', '/o/acme/settings/members', '/o/acme']) expect([path, isGuestsPage(path, projects)]).toEqual([path, false])
  // a guest of single documents has no project to search
  for (const none of [undefined, []]) expect(isGuestsPage('/o/acme/specs/search', none)).toBe(false)
})
