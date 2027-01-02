/** What a person sees of a review that they write (PRQ-5), for each state of it: comments, conversations, answers, and what may be decided, with the reason when not. */
import { describe, expect, test } from 'bun:test'
import type { MySetupHandover, PullRequestConversation, PullRequestDraft, PullRequestOwnReviewAnswer, PullRequestPageAnswer, PullRequestRepair } from '@nexgile/platform-client'
import { PlatformApiError } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { HandedOrg } from '../../../../shell/OrgRoute'
import { ConversationCard, isShown } from '../ConversationCard'
import { Against, Decide } from '../Decide'
import { DraftCard } from '../DraftCard'
import { REVIEW, type OwnReview, type OwnReviewStore, type Text } from '../own-review'
import { isBeingRepaired } from '../Repair'
import { stoppedWord, writingRefusal } from '../words'

setupI18n()
const t = i18n.t.bind(i18n)
const words = (key: string, values?: Record<string, unknown>) => t(`web.pullRequests.${key}`, values ?? {})
const org = { orgId: '01890000-0000-7000-8000-000000000001', slug: 'acme', orgName: 'Acme', step: 'git' } as unknown as MySetupHandover
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><HandedOrg handover={org}>{node}</HandedOrg></I18nextProvider>)
const read = (page: string) => page.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ')

const HEAD = 'a'.repeat(40)
const ID = '01890000-0000-7000-8000-0000000000d1'
const PLACE = { path: 'src/checkout.ts', side: 'new', from: 87, to: 87 } as const
const known = (over: Partial<PullRequestDraft> = {}): PullRequestDraft => ({ id: ID, version: 1, body: 'Is it?', place: PLACE, marked: { ...PLACE, head: HEAD }, isLost: false, replyTo: null, words: null, savedAt: '2026-12-31T10:00:00.000Z', repair: null, ...over })
const text = (over: Partial<Text> = {}): Text => ({ id: ID, body: 'Is it?', stored: 'Is it?', version: 1, tried: [], at: null, known: known(), isOpen: false, isSaving: false, error: null, other: null, ...over })
const mine = (over: { me?: Partial<PullRequestOwnReviewAnswer['me']>; may?: Partial<PullRequestOwnReviewAnswer['may']>; sending?: PullRequestOwnReviewAnswer['sending'] } = {}): PullRequestOwnReviewAnswer => ({
  head: HEAD, version: 0, body: '', drafts: [], sending: over.sending ?? null, me: { account: 'linked', login: 'olivia-acme', own: null, mayApproveOwn: false, ...over.me },
  may: { comment: true, approve: true, merge: true, repair: true, ask: true, ...over.may }, repairs: [],
})
const review = (answer: PullRequestOwnReviewAnswer | null, over: Partial<OwnReview> = {}): OwnReview => ({ answer, error: null, isReading: false, review: text({ id: REVIEW, body: '', stored: '', known: null }), comments: [], isUnsaved: false, isLocked: answer?.sending?.state === 'sending', ...over })
const storeOf = (own: OwnReview): OwnReviewStore => ({ subscribe: () => () => {}, now: () => own, text: (id: string) => own.comments.find((one) => one.id === id) ?? null } as unknown as OwnReviewStore)

const draft = (over: Partial<Text> = {}, isLocked = false) => html(<ul><DraftCard store={storeOf(review(mine(), { comments: [text(over)], isLocked }))} id={ID} name="Olivia Owner" host="GitHub" startRepair={async () => {}} /></ul>)

describe('a comment that is not sent yet', () => {
  test('says where it stands, that it is a draft, and that it goes with the review', () => {
    const page = read(draft())
    expect(page).toContain(words('write.besideOne', { from: 87, to: 87 }))
    expect(page).toContain(words('write.draft'))
    expect(page).toContain(words('write.withReview'))
    expect(page).toContain('Is it?')
    expect(draft()).toMatch(/data-change="".*data-repair-this="".*data-delete=""/s)
  })
  test('open it is a field with the name of its place; nothing to keep while it is empty', () => {
    const page = draft({ isOpen: true, body: '' })
    expect(page).toMatch(/<textarea[^>]*aria-labelledby=/)
    expect(page).toMatch(/<button[^>]*disabled=""[^>]*data-keep=""|<button[^>]*data-keep=""[^>]*disabled=""/)
    expect(page).not.toContain('data-repair-this')
  })
  test('whose lines are gone says so, and can go into the text of the review', () => {
    const page = draft({ known: known({ place: null, isLost: true }) })
    expect(read(page)).toContain(words('write.lost', { place: 'src/checkout.ts:87' }))
    expect(page).toContain('data-into-review')
    expect(page).not.toContain('data-repair-this')
  })
  test('that is not stored says so aloud, and keeps its words; one that another tab changed asks which words stay', () => {
    const failed = draft({ body: 'Is it now?', error: new PlatformApiError({ status: 503, code: 'unavailable', message: 'no', requestId: 'r' }) })
    expect(failed).toMatch(/role="alert"[^>]*data-not-stored/)
    expect(failed).toContain('Is it now?')
    const other = draft({ other: { body: 'Theirs <b>', version: 2 } })
    expect(other).toMatch(/data-other="words".*Theirs &lt;b&gt;.*data-take-mine.*data-take-other/s)
    expect(read(draft({ other: { body: null, version: 0 } }))).toContain(words('write.otherGone'))
  })
  test('what the host said about it stands on it, as words and never as HTML', () => {
    const page = draft({ known: known({ words: 'line must be <script>part</script> of the diff' }) })
    expect(page).toContain('data-host-words')
    expect(page).not.toContain('<script>')
  })
  test('cannot be changed while the review is on its way', () => {
    expect(draft({}, true)).not.toMatch(/data-change|data-delete|data-repair-this/)
  })
})

const conversation = (over: Partial<PullRequestConversation> = {}): PullRequestConversation => ({
  key: 'k1', path: 'src/checkout.ts', place: PLACE, isOutdated: false, isSolved: false, isAboutFinding: false, repair: null,
  comments: [{ id: '1', author: { name: 'eddie <b>', isMe: false, isProgram: false }, body: 'Why **87**?', isCut: false, at: '2026-12-31T10:00:00.000Z', url: 'https://github.test/c/1', verdict: null }], ...over,
})
const talk = (over: Partial<PullRequestConversation> = {}, props: { canAnswer?: boolean; children?: ReactNode } = {}) =>
  html(<ul><ConversationCard conversation={conversation(over)} host="GitHub" onAnswer={props.canAnswer === false ? undefined : () => {}} startRepair={async () => {}}>{props.children}</ConversationCard></ul>)

describe('a conversation at the Git host', () => {
  test('shows who said what, with the way to it there, an answer and a repair', () => {
    const page = talk()
    expect(read(page)).toContain('eddie <b>')
    expect(page).toContain('<strong class="font-semibold">87</strong>')
    expect(page).toMatch(/href="https:\/\/github\.test\/c\/1" target="_blank" rel="noopener noreferrer"/)
    expect(page).toMatch(/data-answer="".*data-repair-this=""/s)
  })
  test('that is solved is folded and has no repair; one that nobody can answer has no button', () => {
    expect(talk({ isSolved: true })).toMatch(/<details>.*data-show-solved/s)
    expect(talk({ isSolved: true })).not.toContain('data-repair-this')
    expect(talk({ key: null })).not.toMatch(/data-answer=|data-repair-this/)
    expect(talk({}, { canAnswer: false })).not.toContain('data-answer=')
  })
  test('is one time on the page when it is a finding that the page shows itself', () => {
    expect(isShown(conversation({ isAboutFinding: true }), true)).toBe(false)
    expect(isShown(conversation({ isAboutFinding: true }), false)).toBe(true)
    expect(isShown(conversation(), true)).toBe(true)
  })
  test('an address that is no web address is no link', () => {
    const [one] = conversation().comments
    expect(talk({ comments: [{ ...one!, url: 'javascript:alert(1)' }] })).not.toContain('javascript:')
  })
  test('a repair is offered again only when the last one ended without a result', () => {
    const repair = (state: string, pullRequest: object | null = null) => ({ threadId: ID, state, link: null, pullRequest } as unknown as PullRequestRepair)
    expect(isBeingRepaired(null)).toBe(false)
    expect(isBeingRepaired(repair('working'))).toBe(true)
    expect(isBeingRepaired(repair('failed'))).toBe(false)
    expect(isBeingRepaired(repair('finished', { state: 'open' }))).toBe(true)
    expect(isBeingRepaired(repair('finished', { state: 'closed' }))).toBe(false)
  })
})

const PAGE = { state: 'open', head: HEAD, number: 214, baseRef: 'main', repository: { provider: 'github' } } as unknown as PullRequestPageAnswer
const decide = (answer: PullRequestOwnReviewAnswer | null, over: { own?: Partial<OwnReview>; page?: Partial<PullRequestPageAnswer>; ways?: readonly 'merge'[] | null } = {}) => {
  const own = review(answer, over.own)
  return html(
    <Decide
      client={{} as never} at={{ orgId: org.orgId, repositoryId: ID, number: 214 }} store={storeOf(own)} own={own} page={{ ...PAGE, ...over.page }} head={HEAD} host="GitHub" places={{ nameOf: () => 'checkout.ts', hrefOf: () => '#' }}
      ways={over.ways === undefined ? ['merge'] : over.ways} stray={[]} mustBeFixed={0} name="Olivia Owner" startRepair={null} onChanged={() => {}} onGo={() => {}} fieldId="text" titleId="title"
    />,
  )
}
/** The buttons that are there, and which of them can be pressed. */
const buttons = (page: string) => Object.fromEntries([...page.matchAll(/<button([^>]*)>/g)].flatMap(([, all]) => {
  const name = /data-decision="(\w+)"/.exec(all!)?.[1] ?? (/data-merge=""/.test(all!) ? 'merge' : null)
  return name ? [[name, !/ disabled=""/.test(all!)]] : []
}))

describe('what a person is told before they merge (#2296)', () => {
  const told = (mustBeFixed: number, page: Partial<PullRequestPageAnswer> = {}) => [...html(<Against page={{ ...PAGE, checksAre: 'passing', review: 'approved', ...page }} mustBeFixed={mustBeFixed} />).matchAll(/<li.*?<span[^>]*>(.*?)<\/span><\/li>/g)].map(([, text]) => text)
  test('nothing when nothing speaks against it', () => {
    expect(html(<Against page={{ ...PAGE, checksAre: 'passing', review: 'approved' }} mustBeFixed={0} />)).toBe('')
    expect(html(<Against page={{ ...PAGE, checksAre: 'none', review: 'review_required' }} mustBeFixed={0} />)).toBe('')
  })
  test('open mistakes, red checks and checks that run, and changes that somebody asked for', () => {
    expect(told(1)).toEqual([words('merge.against.mustBeFixed_one')])
    expect(told(3)).toEqual([words('merge.against.mustBeFixed_other', { number: '3' })])
    expect(told(0, { checksAre: 'pending' })).toEqual([words('merge.against.checksRun')])
    expect(told(2, { checksAre: 'failing', review: 'changes_requested' })).toEqual([words('merge.against.mustBeFixed_other', { number: '2' }), words('merge.against.checksRed'), words('merge.against.changes')])
  })
})

describe('what a person may decide', () => {
  test('with an account of their own: everything, in their name', () => {
    const page = decide(mine())
    expect(buttons(page)).toEqual({ approve: true, ask_for_changes: true, merge: true })
    expect(read(page)).toContain(words('decide.as', { login: 'olivia-acme', host: 'GitHub' }))
  })
  test('comments alone go when there are some, and it says how many', () => {
    const page = decide(mine(), { own: { comments: [text()] } })
    expect(buttons(page)).toEqual({ approve: true, ask_for_changes: true, merge: true, comment: true })
    expect(page).toContain('data-goes-with="1"')
  })
  test('not their own, nor what an agent wrote for them, unless the organisation lets them: with the reason', () => {
    for (const [own, key] of [['author', 'ownAuthor'], ['agent', 'ownAgent']] as const) {
      const page = decide(mine({ me: { own } }))
      expect(buttons(page)).toEqual({ approve: false, ask_for_changes: own === 'agent', merge: true })
      expect(read(page)).toContain(words(`decide.${key}`))
      const allowed = decide(mine({ me: { own, mayApproveOwn: true } }))
      expect(buttons(allowed)).toMatchObject({ approve: true })
      expect(read(allowed)).not.toContain(words(`decide.${key}`))
    }
  })
  test('nobody asks for changes on their own where the Git host always refuses it, and it says so', () => {
    for (const [provider, url, refuses] of [
      ['github', 'https://github.com/acme/shop/pull/214', true], ['bitbucket', 'https://git.acme.test/projects/S/repos/shop/pull-requests/214', true],
      ['bitbucket', 'https://bitbucket.org/acme/shop/pull-requests/214', false], ['gitlab', 'https://gitlab.com/acme/shop/-/merge_requests/214', false], ['azure_devops', 'https://dev.azure.com/acme/s/_git/shop/pullrequest/214', false],
    ] as const) {
      for (const mayApproveOwn of [false, true]) {
        const page = decide(mine({ me: { own: 'author', mayApproveOwn } }), { page: { url, repository: { ...PAGE.repository, provider } } })
        expect([url, buttons(page)]).toEqual([url, { approve: mayApproveOwn, ask_for_changes: !refuses, merge: true }])
        expect([url, read(page).includes(words('decide.ownChanges', { host: 'GitHub' }))]).toEqual([url, refuses])
      }
    }
    // what our program opened for them, the host takes as somebody else's
    expect(read(decide(mine({ me: { own: 'agent' } })))).not.toContain(words('decide.ownChanges', { host: 'GitHub' }))
  })
  test('without an account only comments go, by our program, and it says how to get one', () => {
    for (const account of ['not_linked', 'ended', 'sso', 'no_sign_in', 'turned_off'] as const) {
      const page = decide(mine({ me: { account, login: null } }), { own: { comments: [text()] } })
      expect([account, buttons(page)]).toEqual([account, { approve: false, ask_for_changes: false, merge: false, comment: true }])
      expect(page).toContain(`data-account="${account}"`)
      expect(read(page)).toContain(words('decide.byProgram'))
      expect([account, page.includes('data-link-account')]).toEqual([account, account === 'not_linked' || account === 'ended' || account === 'sso'])
    }
  })
  test('a Viewer reads why there is no button', () => {
    const page = decide(mine({ may: { comment: false, approve: false, merge: false, repair: false } }))
    expect(buttons(page)).toEqual({})
    expect(page).not.toContain('<textarea')
    expect(read(page)).toContain(words('decide.onlyRead'))
  })
  test('nothing about a commit that is not the newest, and no decision about one that is closed or merged', () => {
    const old = decide(mine(), { page: { head: 'b'.repeat(40) } })
    expect(buttons(old)).toEqual({ approve: false, ask_for_changes: false, merge: false })
    expect(old).toContain('data-newer')
    for (const state of ['closed', 'merged'] as const) {
      const page = decide(mine(), { page: { state }, own: { comments: [text()] } })
      expect(buttons(page)).toEqual({ comment: true })
      expect(page).toContain('data-not-open')
    }
  })
  test('while it is on its way there is nothing to press; stopped, it says what is there and what is not', () => {
    const sending = { state: 'sending', decision: 'approve', asMe: true, problem: null, part: null, words: null, total: 3, there: 0, at: '2026-12-31T10:00:00.000Z' } as const
    expect(buttons(decide(mine({ sending })))).toEqual({})
    const stopped = decide(mine({ sending: { ...sending, state: 'stopped', problem: 'refused', part: 'comment', words: 'No such <b>line</b>', there: 2 } }))
    expect(buttons(stopped)).toMatchObject({ approve: true })
    expect(read(stopped)).toContain('No such <b>line</b>')
    expect(read(stopped)).toContain(words('decide.stopped.some', { host: 'GitHub', there: '2', total: '3', count: 3 }))
    const sent = decide(mine({ sending: { ...sending, state: 'sent', there: 3 } }))
    expect(sent).toContain('data-sending="sent"')
  })
  test('while its own part is not read, it says so', () => {
    expect(decide(null)).toContain('data-decide="reading"')
    expect(decide(null, { own: { error: new PlatformApiError({ status: 503, code: 'unavailable', message: 'no', requestId: 'r' }) } })).toMatch(/<button/)
  })
})

test('every reason of the platform and of a sending has its words', () => {
  const values = { host: 'GitHub', words: 'x' }
  for (const reason of ['changed', 'being_sent', 'too_many', 'nothing_to_send', 'lines_gone', 'account', 'own', 'closed', 'host', 'gone', 'fork']) {
    const { key } = writingRefusal(new PlatformApiError({ status: 409, code: 'conflict', message: 'no', requestId: 'r', details: { reason, words: 'x' } }), 'GitHub')
    expect([reason, key.startsWith('web.pullRequests.refused.'), t(key, values) !== key]).toEqual([reason, true, true])
  }
  for (const problem of ['away', 'account', 'no_access', 'head_moved', 'lines_gone', 'own', 'no_right', 'internal', 'refused'] as const) {
    expect(stoppedWord(t, { state: 'stopped', decision: 'approve', asMe: true, problem, part: null, words: 'x', total: 0, there: 0, at: '' }, 'GitHub')).not.toMatch(/^web\.|\{\{/)
  }
})
