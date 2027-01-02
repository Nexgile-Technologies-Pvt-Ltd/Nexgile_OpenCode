/** HLP-2: the page "Say what you want to build": what it shows of its chat, the words that are kept, and the page somebody writes themselves. */
import { describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import { AGENT_CHAT_LIMITS, ApplyAgentChatProposalBody, CreateSpecBody, type AgentChatMessage } from '@nexgile/platform-client'
import { CHANGE_SENTENCES, PAGES_OF_THE_SHOP } from '../../../../../../packages/spec-model/src/__tests__/fixtures/change-sentences'
import { matchSpecsRoute, startChangePath } from '../../paths'
import { seesNewChange } from '../../permissions'
import { ALLOWED, en } from '../../__tests__/fixtures'
import type { ChatStore } from '../../agent/chat/store'
import { askForDraft, draftWords } from '../ask-agent'
import { agreedOf, cardSentence, isThere, valuesOf, type ChangeProposal } from '../change-card'
import { handOverChange, takeHandedOver } from '../hand-over'
import { asQuestion, begunChange, CHANGE_TEXT_MAX, changeViewOf, keepWords, ownPage, pageThere, readKept, saidLast, startOfForm, stateKey } from '../new-change'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const card = (change: Partial<ChangeProposal> = {}): ChangeProposal => ({
  id: 'p1', kind: 'document', summary: 'A page for it', documentType: 'spec', title: 'Saved basket', name: null, scope: null, markdown: '', specType: 'feature', flow: 'requirements-first', folder: ['Basket'],
  change: { why: 'No page is about it.', template: null, existing: null }, applied: null, ...change,
} as unknown as ChangeProposal)
const said = (text: string): AgentChatMessage => ({ id: `q-${text}`, chatId: ID(9), role: 'person', status: 'done', text, proposals: [] }) as unknown as AgentChatMessage
const answer = (status: AgentChatMessage['status'], proposals: unknown[] = [], id = 'a1'): AgentChatMessage => ({ id, chatId: ID(9), role: 'agent', status, text: 'Here it is.', proposals }) as unknown as AgentChatMessage

describe('the address', () => {
  test('is the project with /new, and holds the folder and the chat', () => {
    expect(startChangePath('acme', 'SHOP')).toBe('/o/acme/specs/SHOP/new')
    expect(startChangePath('acme', 'SHOP', { folderId: ID(1), chatId: ID(2) })).toBe(`/o/acme/specs/SHOP/new?folder=${ID(1)}&chat=${ID(2)}`)
    expect(matchSpecsRoute('SHOP/new')).toEqual({ page: 'newChange', key: 'SHOP' })
    expect(matchSpecsRoute('SHOP/new/x')).toEqual({ page: 'notFound' })
  })
  test('is offered to whoever may make a page or suggest, not to a viewer or a guest', () => {
    const of = (role: keyof typeof ALLOWED, more: object = {}) => seesNewChange({ allowed: ALLOWED[role], ...more })
    expect((['owner', 'admin', 'editor', 'commenter', 'viewer'] as const).map(role => of(role))).toEqual([true, true, true, true, false])
    expect([of('commenter', { guest: true }), of('commenter', { areas: [] })]).toEqual([false, false])
  })
})

describe('what the page shows of its chat', () => {
  test('the field, then that the agent reads, then its card', () => {
    expect(changeViewOf([]).at).toBe('write')
    expect(changeViewOf([said('Baskets')]).at).toBe('write')
    expect(changeViewOf([said('Baskets'), answer('streaming')]).at).toBe('reading')
    expect(changeViewOf([said('Baskets'), answer('done', [card()])])).toMatchObject({ at: 'card', proposal: { id: 'p1' } })
  })
  test('a card shows only when the answer is whole', () => {
    expect(changeViewOf([said('Baskets'), answer('streaming', [card()])]).at).toBe('reading')
  })
  test('an answer without a card is the agent\'s words, and one that broke off leaves the field', () => {
    expect(changeViewOf([said('Hello'), answer('done')]).at).toBe('said')
    // a document of another kind is no answer to this page
    expect(changeViewOf([said('Hello'), answer('done', [{ ...card(), change: undefined }])]).at).toBe('said')
    for (const status of ['failed', 'canceled'] as const) expect(changeViewOf([said('Baskets'), answer(status)]).at).toBe('failed')
  })
  test('the last answer counts, until a page was made: then that one', () => {
    const second = answer('done', [card({ id: 'p2', title: 'Basket on every device' })], 'a2')
    expect(changeViewOf([said('One'), answer('done', [card()]), said('Two'), second])).toMatchObject({ at: 'card', proposal: { id: 'p2' } })
    const made = card({ applied: { created: { type: 'spec', id: ID(3), specSlug: 'saved-basket' } } as never })
    expect(changeViewOf([said('One'), answer('done', [made]), said('Go on'), answer('streaming', [], 'a2')])).toMatchObject({ at: 'made', proposal: { id: 'p1' } })
  })
  test('is another one than before once something was said, answered or agreed to', () => {
    const before = stateKey([said('One'), answer('done', [card()])])
    expect(stateKey([said('One'), answer('done', [card()])])).toBe(before)
    const others = [
      [said('One'), answer('done', [card({ applied: { created: { type: 'spec', id: ID(3), specSlug: 'saved-basket' } } as never })])],
      [said('One'), answer('done', [card()]), said('Two')],
      [said('One'), answer('failed', [card()])],
    ]
    for (const now of others) expect(stateKey(now)).not.toBe(before)
  })
  test('the words of the field are the last that were said', () => {
    expect(saidLast([said('One'), answer('done'), said('Two')])).toBe('Two')
    expect(saidLast([])).toBe('')
  })
})

describe('the question', () => {
  const cut = (file: string) => en('specs.newChange.ask.rest', { file })
  test('is what was said', () => {
    expect(asQuestion('  Customers find their basket again. ', cut)).toEqual({ text: 'Customers find their basket again.', file: null })
  })
  test('5,000 words go whole in a file, and the question says so and fits', async () => {
    const words = Array.from({ length: 5_000 }, (_, i) => `basket${i % 10}`).join(' ')
    expect(words.length).toBeLessThanOrEqual(CHANGE_TEXT_MAX)
    const { text, file } = asQuestion(words, cut)
    expect(text.length).toBeLessThanOrEqual(AGENT_CHAT_LIMITS.messageChars)
    expect(text).toStartWith('basket0 basket1')
    expect(text).toEndWith('The whole text is in the file what-i-want.txt.')
    expect(await file!.text()).toBe(words)
  })
  test('a sign of two units at the cut is not torn', () => {
    const { text } = asQuestion('🛒'.repeat(AGENT_CHAT_LIMITS.messageChars + 1), cut)
    expect(text.isWellFormed()).toBe(true)
  })
})

describe('the card', () => {
  const says = (one: ChangeProposal, change = {}) => cardSentence(one, en, { ...valuesOf(one), ...change })
  test('says the page, its place and its kind in one sentence', () => {
    expect(says(card())).toBe('I would make a new page of requirements under Basket: Saved basket.')
    expect(says(card({ folder: undefined as never }))).toBe('I would make a new page of requirements: Saved basket.')
    expect(says(card({ specType: 'bugfix', flow: null }))).toBe('I would make a new page for the bug under Basket: Saved basket.')
    expect(says(card({ flow: 'quick' }), { folder: ['Shop', 'Basket'] })).toBe('I would make a new page of requirements for a small change under Shop / Basket: Saved basket.')
    expect(says(card({ change: { why: 'It is there.', template: null, existing: { specId: ID(4), slug: 'saved-basket' } } }))).toBe('There is a page about it already: Saved basket. I would change that one.')
  })
  test('goes back as it was when nothing was changed on it', () => {
    expect(agreedOf(card(), valuesOf(card()))).toBeUndefined()
    expect(agreedOf(card(), { ...valuesOf(card()), title: ' Saved basket ' })).toBeUndefined()
  })
  test('goes back whole when something was changed, in the form the server reads', () => {
    const changed = (change: object) => agreedOf(card(), { ...valuesOf(card()), ...change })
    expect(changed({ title: 'Baskets' })).toEqual({ title: 'Baskets', specType: 'feature', flow: 'requirements-first', folder: ['Basket'], template: null })
    expect(changed({ kind: 'small' })).toMatchObject({ specType: 'feature', flow: 'quick' })
    expect(changed({ kind: 'bug', template: 'ai_feature' })).toMatchObject({ specType: 'bugfix', flow: null, template: null })
    expect(changed({ folder: [] })).toMatchObject({ folder: null })
    for (const change of [{ title: 'Baskets' }, { kind: 'bug' }, { folder: [] }, { template: 'data_migration' }]) expect(ApplyAgentChatProposalBody.safeParse({ proposalId: 'p1', change: changed(change) }).success).toBe(true)
  })
  test('keeps design first when only the name changes', () => {
    const designFirst = card({ flow: 'design-first' })
    expect(agreedOf(designFirst, { ...valuesOf(designFirst), title: 'Baskets' })).toMatchObject({ flow: 'design-first' })
  })
})

describe('the card of a feature, where each has one page (DPH-7)', () => {
  const feature = (change: Partial<ChangeProposal> = {}) => card({ documentType: 'feature', name: 'saved-basket', specType: null, flow: null, folder: undefined as never, ...change })
  const there = feature({ change: { why: 'x', template: null, existing: null, page: { documentId: ID(5), name: 'saved-basket' } } })
  const says = (one: ChangeProposal, change = {}) => cardSentence(one, en, { ...valuesOf(one, ['Basket']), ...change })
  test('says that a page is made for it, or that it has one', () => {
    expect(says(feature())).toBe('I would make a page for a new feature: Saved basket.')
    expect(says(feature(), { title: 'Baskets' })).toBe('I would make a page for a new feature: Baskets.')
    expect(says(there)).toBe('The feature has a page already: Saved basket. Nothing of it is built yet, so I would write this into that page.')
    expect([isThere(feature()), isThere(there), isThere(card())]).toEqual([false, true, false])
  })
  test('only its name goes back, never a folder', () => {
    expect(agreedOf(feature(), valuesOf(feature(), ['Basket']))).toBeUndefined()
    const changed = agreedOf(feature(), { ...valuesOf(feature(), ['Basket']), title: 'Baskets' })
    expect(changed).toEqual({ title: 'Baskets', specType: 'feature', flow: null, folder: null, template: null })
    expect(ApplyAgentChatProposalBody.safeParse({ proposalId: 'p1', change: changed }).success).toBe(true)
  })
  test('a change of a feature stands under that feature, wherever the person began', () => {
    const change = card({ folder: undefined as never, feature: { id: ID(6), name: 'checkout', title: 'Checkout' } })
    expect(cardSentence(change, en, valuesOf(change, ['Basket']))).toBe('I would make a new page of requirements: Saved basket.')
    expect(agreedOf(change, valuesOf(change, ['Basket']))).toBeUndefined()
  })
})

describe('Write it myself', () => {
  const page = (words: string, more = {}) => ownPage(words, { untitled: 'New page', ...more })
  test('the page has the first words as its name, all of them in it, and the kind they say', () => {
    expect(page('Customers find their basket again. On every device.')).toEqual({ name: 'Customers find their basket again', type: 'feature', flow: 'requirements-first', designLevel: 'high-level', description: 'Customers find their basket again. On every device.' })
    for (const { text, kind } of CHANGE_SENTENCES) {
      const { type, flow } = page(text)
      expect([text, type, flow ?? null]).toEqual([text, kind === 'bug' ? 'bugfix' : 'feature', kind === 'bug' ? null : kind === 'small' ? 'quick' : 'requirements-first'])
    }
  })
  test('without words, or with signs alone, it is a new page, and another one has a number', () => {
    expect(page('  ')).toMatchObject({ name: 'New page' })
    expect(page('  ')).not.toHaveProperty('description')
    expect(page('???')).toMatchObject({ name: 'New page', description: '???' })
    expect(page('', { number: 3 }).name).toBe('New page (3)')
  })
  test('is one the server takes: one word, a text in Hindi, a link, 5,000 words', () => {
    for (const words of ['basket', 'ग्राहक हर डिवाइस पर अपनी टोकरी फिर से देखें।', 'https://tickets.example.test/SHOP-12', 'basket '.repeat(5_000)]) {
      const made = CreateSpecBody.safeParse(page(words, { folderId: ID(1), repositoryId: ID(2) }))
      expect([words.slice(0, 40), made.success]).toEqual([words.slice(0, 40), true])
    }
  })
  test('the form with all choices begins with the same name, kind and words', () => {
    expect(startOfForm('Customers find their basket again. On every device.')).toEqual({ name: 'Customers find their basket again', type: 'feature', flow: 'requirements-first', description: 'Customers find their basket again. On every device.' })
    expect(startOfForm('The total is wrong when two coupons are used')).toMatchObject({ type: 'bugfix' })
    expect(startOfForm('The total is wrong when two coupons are used')).not.toHaveProperty('flow')
    expect(startOfForm('???')).toMatchObject({ name: '', description: '???' })
  })
  test('asks first when a page is about it already', () => {
    for (const { text, page: there } of CHANGE_SENTENCES) expect([text, pageThere(text, PAGES_OF_THE_SHOP)?.title ?? null]).toEqual([text, there ?? null])
    expect(pageThere('Gift card', PAGES_OF_THE_SHOP)?.title).toBe('Gift cards')
    expect(pageThere('', PAGES_OF_THE_SHOP)).toBeNull()
    // of two that are nearly the same, the one of exactly this name
    expect(pageThere('gift card', [{ title: 'Gift cards' }, { title: 'Gift card' }])?.title).toBe('Gift card')
  })
})

describe('the words of the last visit', () => {
  function storage() {
    const kept = new Map<string, string>()
    return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
  }
  const words = { text: 'Baskets', files: [{ id: ID(5), name: 'notes.md' }], chatId: ID(6) }
  test('are there again, for this person and this project only', () => {
    const store = storage()
    keepWords('u1', 'p1', words, store)
    expect(readKept('u1', 'p1', store)).toEqual(words)
    for (const [user, project] of [['u2', 'p1'], ['u1', 'p2']] as const) expect(readKept(user, project, store)).toEqual({ text: '', files: [], chatId: null })
  })
  test('go when there is nothing left, and after 60 days', () => {
    const store = storage()
    const day = 86_400_000
    keepWords('u1', 'p1', words, store, 0)
    expect(readKept('u1', 'p1', store, 60 * day).text).toBe('Baskets')
    expect(readKept('u1', 'p1', store, 61 * day).text).toBe('')
    keepWords('u1', 'p1', { text: '  ', files: [], chatId: null }, store)
    expect(store.kept.size).toBe(0)
    // files alone were asked about: the chat is what there is to come back to
    keepWords('u1', 'p1', { text: '', files: [], chatId: ID(6) }, store)
    expect(readKept('u1', 'p1', store).chatId).toBe(ID(6))
  })
  test('a change that was begun is offered with its first words, and one of files alone without any (QAL-1)', () => {
    const store = storage()
    expect(begunChange('u1', 'p1', store)).toBeNull()
    keepWords('u1', 'p1', { text: `A basket\n\n that stays ${'x'.repeat(200)}`, files: [], chatId: null }, store)
    const { words: begins } = begunChange('u1', 'p1', store)!
    expect(begins).toStartWith('A basket that stays xx')
    expect([[...begins!].length <= 100, begins!.at(-1)]).toEqual([true, '…'])
    expect([begunChange('u2', 'p1', store), begunChange('u1', 'p2', store)]).toEqual([null, null])
    for (const alone of [{ files: words.files, chatId: null }, { files: [], chatId: ID(6) }]) {
      keepWords('u1', 'p1', { text: ' ', ...alone }, store)
      expect(begunChange('u1', 'p1', store)).toEqual({ words: null })
    }
    expect(begunChange('u1', 'p1', store, Date.now() + 61 * 86_400_000)).toBeNull()
  })
  test('what is broken, or a browser that keeps nothing, leaves an empty field', () => {
    for (const value of ['', '{', 'null', '[]', '{"text":3,"at":1}', '{"text":"a"}']) expect(readKept('u1', 'p1', { ...storage(), getItem: () => value })).toEqual({ text: '', files: [], chatId: null })
    expect(readKept('u1', 'p1', { ...storage(), getItem: () => JSON.stringify({ text: 'a', at: Date.now(), files: [{ id: 1 }, null, { id: 'x', name: 'y', more: 1 }], chatId: '../x' }) })).toEqual({ text: 'a', files: [{ id: 'x', name: 'y' }], chatId: null })
    const refuses = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') }, removeItem: () => { throw new Error('no') } }
    expect(() => keepWords('u1', 'p1', words, refuses)).not.toThrow()
    expect(readKept('u1', 'p1', refuses)).toEqual({ text: '', files: [], chatId: null })
    expect(readKept('u1', 'p1', null)).toEqual({ text: '', files: [], chatId: null })
  })
})

describe('words of the page where a spec begins', () => {
  const words = { text: 'Baskets', files: [] }
  test('are taken once, and by the project they are for', () => {
    handOverChange('p1', words)
    expect([takeHandedOver('p1'), takeHandedOver('p1')]).toEqual([words, null])
    handOverChange('p1', words)
    expect([takeHandedOver('p2'), takeHandedOver('p1')]).toEqual([null, null])
  })
})

describe('the request for the first draft that is refused', () => {
  const t = en as unknown as TFunction
  const words = draftWords(card(), t)
  const refused = async (draft: string) => {
    let now = draft
    const store = { ask: async () => false, setDraft: (text: string) => { now = text }, setTask: () => {}, snapshot: () => ({ draft: now }) } as unknown as ChatStore
    for (const _ of [1, 2]) expect(await askForDraft(store, card(), { type: 'spec', id: ID(3), specSlug: 'saved-basket' } as never, t)).toBe(false)
    return now
  }
  test('waits in the box once, above what somebody has begun there', async () => {
    expect(await refused('')).toBe(words)
    expect(await refused('Is the limit per day')).toBe(`${words}\n\nIs the limit per day`)
  })
})
