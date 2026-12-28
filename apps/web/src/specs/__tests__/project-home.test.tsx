/**
 * ACC-3.2: the project home's blocks without a browser: this browser's list of what the person opened (kept per
 * person and project, newest first, each thing once, at most 20; what is not the module's own is dropped), the prompt
 * chips and what each puts in the agent drawer, where each Needs attention entry leads, what the question box does with
 * the project's chat (sent at once, or put in the drawer's box), and the blocks as they render, empty or full.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, PROJECT_HOME_PROMPTS, type AgentChatMessageContext, type ProjectHome } from '@nexgile/platform-client'
import {
  approvalHref,
  askFromHome,
  attentionTotal,
  automationCallHref,
  blockedHref,
  commentsHref,
  fillFromHome,
  homeDocumentLabel,
  knownPrompts,
  PHASE_DOCUMENT_KEYS,
  promptHref,
  PROMPT_WORDS,
  proposalHref,
  sendsAtOnce,
  suggestionsHref,
  type HomeAgent,
} from '../home/home-model'
import { ContinueView, HomeAsk, NeedsAttentionView } from '../home/ProjectHomeBlocks'
import { forgetRecentHref, readRecent, RECENT_KEPT, RECENT_LABEL_MAX, recentKey, recordRecent, type RecentEntry } from '../home/recent'
import { en, render, textOf } from './fixtures'
import { dayWords } from '../urgent/model'

const PLACE = { orgSlug: 'acme', projectKey: 'NEX' }
const SCOPE = { userId: 'u-1', orgId: 'o-1', projectId: 'p-1' }
const NOW = Date.parse('2026-12-19T12:00:00.000Z')
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

class MemoryStorage {
  readonly map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

const refusing = {
  getItem(): string | null {
    throw new Error('SecurityError')
  },
  setItem(): void {
    throw new Error('QuotaExceededError')
  },
}

function home(overrides: Partial<ProjectHome['needsAttention']> = {}, prompts: ProjectHome['prompts'] = []): ProjectHome {
  const none = { count: 0, items: [] }
  return { needsAttention: { approvals: none, suggestions: none, comments: none, statusProposals: none, blockedItems: none, automationCalls: none, urgentFixes: none, ruleChecks: none, expertQuestions: none, contractClauses: none, questionSets: none, restrictedTexts: none, ...overrides }, prompts, checklist: [], areas: null, rules: null, sources: null }
}

describe('this browser\'s list of what the person opened', () => {
  test('newest first, each thing once (opening it again moves it up), per person and project', () => {
    const s = new MemoryStorage()
    recordRecent(SCOPE, { kind: 'document', id: 'd1', label: 'Sign-in › Requirements', href: '/o/acme/specs/NEX/s/sign-in/requirements' }, NOW - 3000, s)
    recordRecent(SCOPE, { kind: 'workItem', id: 'w1', label: 'NEX-1 Lock the account', href: '/o/acme/specs/NEX/items/NEX-1' }, NOW - 2000, s)
    recordRecent(SCOPE, { kind: 'document', id: 'd1', label: 'Sign-in › Requirements', href: '/o/acme/specs/NEX/s/sign-in/requirements' }, NOW - 1000, s)
    expect(readRecent(SCOPE, s).map(e => `${e.kind}:${e.id}`)).toEqual(['document:d1', 'workItem:w1'])
    // a work item and a document with the same id are two things
    recordRecent(SCOPE, { kind: 'workItem', id: 'd1', label: 'NEX-2 Same id', href: '/o/acme/specs/NEX/items/NEX-2' }, NOW, s)
    expect(readRecent(SCOPE, s)).toHaveLength(3)
    recordRecent(SCOPE, { kind: 'file', id: 'd1', label: 'Kick-off.md', href: '/o/acme/specs/NEX/knowledge/d1' }, NOW + 1, s)
    expect(readRecent(SCOPE, s).map(e => e.kind)).toEqual(['file', 'workItem', 'document', 'workItem'])
    // another person, or another project, has a list of its own
    expect(readRecent({ ...SCOPE, userId: 'u-2' }, s)).toEqual([])
    expect(readRecent({ ...SCOPE, projectId: 'p-2' }, s)).toEqual([])
    expect(recentKey(SCOPE)).toBe('nexgile.specs.recent.u-1.o-1.p-1')
  })

  test('at most 20 kept; a label is trimmed and cut at 300 characters; an empty label or another site\'s address is not kept', () => {
    const s = new MemoryStorage()
    for (let i = 0; i < RECENT_KEPT + 5; i++) recordRecent(SCOPE, { kind: 'document', id: `d${i}`, label: `Doc ${i}`, href: `/o/acme/specs/NEX/product/d${i}` }, NOW + i, s)
    const list = readRecent(SCOPE, s)
    expect(list).toHaveLength(RECENT_KEPT)
    expect(list[0]!.id).toBe(`d${RECENT_KEPT + 4}`)
    const long = recordRecent(SCOPE, { kind: 'document', id: 'long', label: `  ${'x'.repeat(400)}  `, href: '/o/acme/specs/NEX/product/long' }, NOW + 100, s)
    expect(long[0]!.label).toBe('x'.repeat(RECENT_LABEL_MAX))
    for (const href of ['https://evil.test/x', '//evil.test/x', '/\\evil.test', 'javascript:alert(1)']) {
      expect(recordRecent(SCOPE, { kind: 'document', id: 'bad', label: 'Bad', href }, NOW + 200, s).some(e => e.id === 'bad')).toBe(false)
    }
    expect(recordRecent(SCOPE, { kind: 'document', id: 'blank', label: '   ', href: '/o/acme/specs/NEX/product/x' }, NOW + 300, s).some(e => e.id === 'blank')).toBe(false)
  })

  test('what the module did not write is dropped: not JSON, not a list, entries of the wrong shape or with another site\'s address', () => {
    const s = new MemoryStorage()
    for (const raw of ['not json', '{"a":1}', 'null', '42']) {
      s.setItem(recentKey(SCOPE), raw)
      expect(readRecent(SCOPE, s)).toEqual([])
    }
    const good: RecentEntry = { kind: 'workItem', id: 'w1', label: 'NEX-1 Fine', href: '/o/acme/specs/NEX/items/NEX-1', at: NOW }
    s.setItem(recentKey(SCOPE), JSON.stringify([
      { ...good, kind: 'spec' },
      { ...good, href: 'https://evil.test/' },
      { ...good, at: 'yesterday' },
      { ...good, label: 'x'.repeat(RECENT_LABEL_MAX + 1) },
      { ...good, id: '' },
      { ...good, extra: '<script>' },
      good,
    ]))
    expect(readRecent(SCOPE, s)).toEqual([good, good].slice(0, 1))
  })

  test('a browser that refuses storage loses only the list', () => {
    expect(readRecent(SCOPE, refusing)).toEqual([])
    expect(() => recordRecent(SCOPE, { kind: 'document', id: 'd1', label: 'A', href: '/o/a/specs/K/product/a' }, NOW, refusing)).not.toThrow()
    expect(readRecent(SCOPE, null)).toEqual([])
  })

  test('a thing whose page answered not found leaves the list (by its path; the query does not matter)', () => {
    const s = new MemoryStorage()
    recordRecent(SCOPE, { kind: 'workItem', id: 'w1', label: 'NEX-1 Gone', href: '/o/acme/specs/NEX/items/NEX-1' }, NOW, s)
    recordRecent(SCOPE, { kind: 'workItem', id: 'w2', label: 'NEX-2 Here', href: '/o/acme/specs/NEX/items/NEX-2' }, NOW + 1, s)
    expect(forgetRecentHref(SCOPE, '/o/acme/specs/NEX/items/NEX-1?thread=abc', s).map(e => e.id)).toEqual(['w2'])
    expect(readRecent(SCOPE, s).map(e => e.id)).toEqual(['w2'])
  })

  test('a spec that was deleted leaves the list with each of its documents, and one with a longer name stays', () => {
    const s = new MemoryStorage()
    for (const [id, href] of [['d1', 's/basket/requirements'], ['d2', 's/basket/design?chat=c1'], ['d3', 's/basket'], ['d4', 's/basket-merge/requirements']] as const) {
      recordRecent(SCOPE, { kind: 'document', id, label: id, href: `/o/acme/specs/NEX/${href}` }, NOW, s)
    }
    expect(forgetRecentHref(SCOPE, '/o/acme/specs/NEX/s/basket', s).map(e => e.id)).toEqual(['d4'])
  })
})

describe('prompt chips', () => {
  test('every prompt the server knows has words here; one from a newer server is left out', () => {
    for (const p of PROJECT_HOME_PROMPTS) {
      expect(en(PROMPT_WORDS[p].label)).not.toBe(PROMPT_WORDS[p].label)
      if (PROMPT_WORDS[p].prompt) expect(en(PROMPT_WORDS[p].prompt!)).not.toBe(PROMPT_WORDS[p].prompt)
    }
    expect(knownPrompts(['first_spec', 'from_the_future', 'connect_repository'])).toEqual(['first_spec', 'connect_repository'])
  })

  test('Connect a repository opens the Repositories settings; every other chip fills the drawer', () => {
    expect(promptHref('connect_repository', PLACE)).toBe('/o/acme/specs/NEX/settings/repositories')
    expect(PROMPT_WORDS.connect_repository.prompt).toBeNull()
    for (const p of PROJECT_HOME_PROMPTS.filter(p => p !== 'connect_repository')) {
      expect(promptHref(p, PLACE)).toBeNull()
      expect(PROMPT_WORDS[p].prompt).not.toBeNull()
    }
  })
})

describe('Needs attention links', () => {
  const doc = { documentId: ID(1), specSlug: 'sign-in', kind: 'requirements' as const, name: null }
  test('an approval opens the phase\'s document; suggestions the document; comments the document with the thread', () => {
    expect(approvalHref({ specSlug: 'sign-in', phase: 'design' }, PLACE)).toBe('/o/acme/specs/NEX/s/sign-in/design')
    expect(suggestionsHref(doc, PLACE)).toBe('/o/acme/specs/NEX/s/sign-in/requirements')
    expect(commentsHref({ ...doc, threadId: ID(9) }, PLACE)).toBe(`/o/acme/specs/NEX/s/sign-in/requirements?thread=${ID(9)}`)
  })

  test('a project document opens its own page: product, system design, skill, knowledge note', () => {
    const project = { documentId: ID(2), specSlug: null }
    expect(suggestionsHref({ ...project, kind: 'product', name: 'users' }, PLACE)).toBe('/o/acme/specs/NEX/product/users')
    expect(suggestionsHref({ ...project, kind: 'system_design', name: 'billing' }, PLACE)).toBe('/o/acme/specs/NEX/design/billing')
    expect(suggestionsHref({ ...project, kind: 'skill', name: 'review' }, PLACE)).toBe('/o/acme/specs/NEX/skills/review')
    expect(commentsHref({ ...project, kind: 'knowledge', name: null, threadId: ID(3) }, PLACE)).toBe(`/o/acme/specs/knowledge/${ID(2)}?thread=${ID(3)}`)
    // a spec's document whose spec slug is missing has no page to open
    expect(suggestionsHref({ documentId: ID(4), specSlug: null, kind: 'design', name: null }, PLACE)).toBeNull()
  })

  test('a status proposal opens the work items (Check against code); a blocked item its page; a document\'s words', () => {
    expect(proposalHref(PLACE)).toBe('/o/acme/specs/NEX/items')
    expect(blockedHref('NEX-12', PLACE)).toBe('/o/acme/specs/NEX/items/NEX-12')
    expect(homeDocumentLabel({ specName: 'Sign-in', title: 'Requirements' })).toBe('Sign-in › Requirements')
    expect(homeDocumentLabel({ specName: null, title: 'Users' })).toBe('Users')
    for (const key of Object.values(PHASE_DOCUMENT_KEYS)) expect(en(key)).not.toBe(key)
  })

  test('the total is every list\'s count, not only the entries shown', () => {
    expect(attentionTotal(home())).toBe(0)
    expect(attentionTotal(home({ approvals: { count: 12, items: [] }, blockedItems: { count: 3, items: [] } }))).toBe(15)
  })
})

/** A chat store and drawer that record what the home did with them. */
function fakeAgent(state: Partial<{ busy: boolean; references: unknown[]; skill: unknown; sendAnswers: boolean }> = {}) {
  const calls: string[] = []
  const sent: Array<{ context?: AgentChatMessageContext | null }> = []
  const agent: HomeAgent = {
    chat: {
      snapshot: () => ({ busy: state.busy ?? false, references: (state.references ?? []) as never, skill: (state.skill ?? null) as never }),
      open: async (chatId) => void calls.push(`open:${chatId}`),
      setDraft: (text) => void calls.push(`draft:${text}`),
      send: async (opts) => {
        calls.push('send')
        sent.push(opts ?? {})
        return state.sendAnswers ?? true
      },
    },
    openDrawer: () => void calls.push('drawer'),
    context: () => ({ kind: 'page', page: 'specs' }),
  }
  return { agent, calls, sent }
}

describe('the question box and the chips with the project\'s chat', () => {
  test('Enter: a new chat, the question in it, the drawer open, then sent with the drawer\'s context', async () => {
    const { agent, calls, sent } = fakeAgent()
    expect(await askFromHome(agent, 'What does this project need next?')).toBe('sent')
    expect(calls).toEqual(['open:null', 'draft:What does this project need next?', 'drawer', 'send'])
    expect(sent).toEqual([{ context: { kind: 'page', page: 'specs' } }])
  })

  test('nothing typed: nothing happens; spaces only are nothing', async () => {
    const { agent, calls } = fakeAgent()
    expect(await askFromHome(agent, '   \n ')).toBe('empty')
    expect(calls).toEqual([])
  })

  test('not sent, but put in the drawer\'s box: chips or a skill waiting there, a request on its way, a question too long', async () => {
    const cases: Array<[Parameters<typeof fakeAgent>[0], string]> = [
      [{ references: [{ key: 'r' }] }, 'a question'],
      [{ skill: { id: 's' } }, 'a question'],
      [{ busy: true }, 'a question'],
      [{}, 'x'.repeat(AGENT_CHAT_LIMITS.messageChars + 1)],
    ]
    for (const [state, text] of cases) {
      const { agent, calls } = fakeAgent(state)
      expect(await askFromHome(agent, text)).toBe('filled')
      expect(calls).toEqual(['open:null', `draft:${text}`, 'drawer'])
    }
    // 4,000 characters of emoji are 4,000 characters, not 8,000 UTF-16 units: they go
    expect(sendsAtOnce('😀'.repeat(AGENT_CHAT_LIMITS.messageChars), { busy: false, references: [], skill: null })).toBe(true)
  })

  test('a refused send leaves the question in the drawer\'s box (the drawer says why)', async () => {
    const { agent, calls } = fakeAgent({ sendAnswers: false })
    expect(await askFromHome(agent, 'Hello')).toBe('filled')
    expect(calls).toEqual(['open:null', 'draft:Hello', 'drawer', 'send'])
  })

  test('a chip: a new chat with its prompt in the box, the drawer open, nothing sent', async () => {
    const { agent, calls } = fakeAgent()
    await fillFromHome(agent, en(PROMPT_WORDS.first_spec.prompt!))
    expect(calls).toEqual(['open:null', `draft:${en(PROMPT_WORDS.first_spec.prompt!)}`, 'drawer'])
  })
})

describe('the blocks as they render', () => {
  const ask = async () => 'sent' as const
  test('the box with its label and hint, and a chip per prompt in the server\'s order; Connect a repository is a link', () => {
    const html = render(<HomeAsk place={PLACE} prompts={['write_product_overview', 'first_spec', 'connect_repository']} onAsk={ask} onPrompt={() => {}} />)
    expect(html).toContain('data-home-question=""')
    expect(textOf(html)).toContain(en('specs.project.ask.label'))
    expect(textOf(html)).toContain(en('specs.project.ask.hint'))
    const chips = [...html.matchAll(/data-home-prompt="([a-z_]+)"/g)].map(m => m[1])
    expect(chips).toEqual(['write_product_overview', 'first_spec', 'connect_repository'])
    expect(html).toMatch(/<a [^>]*href="\/o\/acme\/specs\/NEX\/settings\/repositories"[^>]*data-home-prompt="connect_repository"/)
    expect(html).toMatch(/<button [^>]*data-home-prompt="first_spec"/)
    expect(textOf(html)).toContain(en('specs.project.prompts.writeProductOverview'))
    // the send button waits for a question
    expect(html).toMatch(/<button [^>]*type="submit"[^>]*disabled=""[^>]*data-home-send=""/)
  })

  test('no chips while the home is read, for a person none applies to, or for prompts this app does not know', () => {
    for (const prompts of [null, [], ['from_the_future']]) {
      expect(render(<HomeAsk place={PLACE} prompts={prompts} onAsk={ask} onPrompt={() => {}} />)).not.toContain('data-home-prompts')
    }
  })

  test('Continue where you left off: the newest five, each a link with its kind; empty, it says what will show', () => {
    const entries: RecentEntry[] = Array.from({ length: 7 }, (_, i) => ({ kind: i % 2 ? 'workItem' : 'document', id: `t${i}`, label: `Thing ${i}`, href: `/o/acme/specs/NEX/items/NEX-${i}`, at: NOW - i * 60_000 }))
    const html = render(<ContinueView entries={entries} now={NOW} locale="en" />)
    expect([...html.matchAll(/data-home-recent="(\w+)"/g)].map(m => m[1])).toEqual(['document', 'workItem', 'document', 'workItem', 'document'])
    expect(textOf(html)).toContain('Thing 0')
    expect(textOf(html)).not.toContain('Thing 5')
    expect(html).toContain('href="/o/acme/specs/NEX/items/NEX-0"')
    expect(textOf(html)).toContain(en('specs.project.continue.workItem'))
    const empty = render(<ContinueView entries={[]} now={NOW} locale="en" />)
    expect(textOf(empty)).toContain(en('specs.project.continue.empty'))
  })

  test('Needs attention: loading, a failure with Retry, nothing waiting', () => {
    expect(render(<NeedsAttentionView snapshot={{ status: 'loading' }} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />)).toContain('data-specs-skeleton')
    const failed = render(<NeedsAttentionView snapshot={{ status: 'error', error: new Error('offline') }} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />)
    expect(failed).toContain('data-specs-problem')
    const none = render(<NeedsAttentionView snapshot={{ status: 'ready', home: home(), error: null, asked: 1 }} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />)
    expect(textOf(none)).toContain(en('specs.project.attention.empty'))
    expect(none).not.toContain('data-attention=')
  })

  test('Needs attention: only the lists with something, each entry linked, how many of how many, the total', () => {
    const at = new Date(NOW - 5 * 60_000).toISOString()
    const blocked = Array.from({ length: 10 }, (_, i) => ({ workItemId: ID(100 + i), key: `NEX-${i + 1}`, title: `Item ${i + 1}`, blockedReason: i === 0 ? '' : 'Waiting on legal', updatedAt: at }))
    const snapshot = {
      status: 'ready' as const,
      asked: 1,
      error: null,
      home: home({
        approvals: { count: 1, items: [{ requestId: ID(1), specId: ID(2), specSlug: 'sign-in', specName: 'Sign-in links', phase: 'requirements', documentId: ID(3), requestedAt: at, requestedByName: 'Eddie Editor' }] },
        comments: { count: 1, items: [{ documentId: ID(4), specId: null, specSlug: null, specName: null, kind: 'product', name: 'users', title: 'Users', threads: 2, threadId: ID(5), latestAt: at }] },
        statusProposals: { count: 1, items: [{ proposalId: ID(6), jobId: ID(7), workItemId: ID(8), key: 'NEX-40', title: 'Rotate keys', verdict: 'partial', createdAt: at }] },
        blockedItems: { count: 12, items: blocked },
      }),
    }
    const html = render(<NeedsAttentionView snapshot={snapshot} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />)
    expect([...html.matchAll(/data-attention="(\w+)"/g)].map(m => m[1])).toEqual(['approvals', 'comments', 'statusProposals', 'blockedItems'])
    expect(html).toContain('data-attention-total="15"')
    const text = textOf(html)
    expect(text).toContain(`Sign-in links › ${en('specs.project.attention.phase.requirements')}`)
    expect(text).toContain(en('specs.project.attention.askedBy', { name: 'Eddie Editor', when: '5 minutes ago' }))
    expect(html).toContain('href="/o/acme/specs/NEX/s/sign-in/requirements"')
    expect(html).toContain(`href="/o/acme/specs/NEX/product/users?thread=${ID(5)}"`)
    expect(text).toContain(en('specs.project.attention.threads', { count: 2, when: '5 minutes ago' }))
    expect(text).toContain(en('specs.project.attention.proposedPartial', { when: '5 minutes ago' }))
    expect(text).toContain(en('specs.project.attention.more', { shown: 10, total: 12 }))
    expect(text).toContain(en('specs.project.attention.blockedNoReason'))
    expect(text).toContain(en('specs.project.attention.blockedBecause', { reason: 'Waiting on legal' }))
    expect(html.match(/data-attention-entry="blocked"/g)).toHaveLength(10)
  })

  test('RUL-5: questions to an expert say how many wait, or how many sentences are to be read, and no day: they have none', () => {
    const snapshot = (waiting: number, toRead: number) => ({ status: 'ready' as const, error: null, asked: 1, home: home({ expertQuestions: { count: 1, items: [{ waiting, toRead, sentAt: new Date(NOW - 3_600_000).toISOString(), sentByName: 'Eddie Editor' }] } }) })
    const shown = (waiting: number, toRead: number) => textOf(render(<NeedsAttentionView snapshot={snapshot(waiting, toRead)} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />))
    expect(shown(8, 2)).toContain('8 questions wait for you')
    expect(shown(1, 0)).toContain('1 question waits for you')
    expect(shown(0, 2)).toContain(en('specs.project.attention.answersToRead', { count: 2 }))
    for (const text of [shown(8, 2), shown(1, 0), shown(0, 2)]) expect(text).not.toMatch(/\{\{|until/)
  })

  test('RUL-3: the rules that wait for the person are one entry with their number, linked to the queue', () => {
    const snapshot = { status: 'ready' as const, error: null, asked: 1, home: home({ ruleChecks: { count: 1, items: [{ waiting: 40, sentAt: new Date(NOW - 3_600_000).toISOString(), sentByName: 'Eddie Editor' }] } }) }
    expect(attentionTotal(snapshot.home)).toBe(1)
    const html = render(<NeedsAttentionView snapshot={snapshot} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />)
    expect([...html.matchAll(/data-attention="(\w+)"/g)].map(m => m[1])).toEqual(['ruleChecks'])
    expect(html).toContain('href="/o/acme/specs/NEX/checks"')
    const text = textOf(html)
    expect(text).toContain(en('specs.project.attention.rulesWaiting', { count: 40 }))
    expect(text).toContain(en('specs.project.attention.askedBy', { name: 'Eddie Editor', when: '1 hour ago' }))
  })

  test('SCP-2: clauses of a contract that are due, with their day, state and list, linked to the clause and counted', () => {
    const clause = (n: number, dueOn: string, number: string | null) => ({ demandId: ID(n), listId: ID(80), listName: 'Contract 2026', number, text: '<b>Archive</b> of invoices', dueOn, delivery: 'in_work' as const })
    const day = new Date(NOW).toISOString().slice(0, 10)
    const snapshot = { status: 'ready' as const, error: null, asked: 1, home: home({ contractClauses: { count: 2, items: [clause(70, '2020-01-31', '4.2'), clause(71, day, null)] } }) }
    expect(attentionTotal(snapshot.home)).toBe(2)
    const html = render(<NeedsAttentionView snapshot={snapshot} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />)
    expect([...html.matchAll(/data-attention="(\w+)"/g)].map(m => m[1])).toEqual(['contractClauses'])
    expect(html).toContain(`href="/o/acme/specs/NEX/demands?list=${ID(80)}&amp;demand=${ID(70)}"`)
    expect(html).not.toContain('<b>Archive')
    const text = textOf(html)
    expect(text).toContain(en('specs.project.attention.clauseOverdue', { date: 'Jan 31, 2020' }))
    // the day itself is not over yet
    expect(text.match(/Overdue/g)).toHaveLength(1)
    expect(text).toContain('In work · Contract 2026')
  })

  test('SCP-6: questions that wait for the person open their own page, with how many and until when', () => {
    const snapshot = { status: 'ready' as const, error: null, asked: 1, home: home({ questionSets: { count: 2, items: [{ setId: ID(90), title: '<b>Dispatch</b>', waiting: 3, dueOn: '2027-01-12' }, { setId: ID(91), title: 'Sales', waiting: 1, dueOn: '2027-01-13' }] } }) }
    expect(attentionTotal(snapshot.home)).toBe(2)
    const html = render(<NeedsAttentionView snapshot={snapshot} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />)
    expect([...html.matchAll(/data-attention="(\w+)"/g)].map(m => m[1])).toEqual(['questionSets'])
    expect(html).toContain(`href="/answer/acme/${ID(90)}"`)
    expect(html).not.toContain('<b>Dispatch')
    expect(textOf(html)).toContain('3 questions wait for you, until Jan 12, 2027')
    expect(textOf(html)).toContain('1 question waits for you, until Jan 13, 2027')
  })

  test('IMP-5: an urgent fix whose spec is overdue: its bug and line, who owes it until when, linked to its page and counted', () => {
    const late = (n: number, workItemKey: string | null, ownerName: string | null) => ({ fixId: ID(n), text: 'Card payments <b>failed</b>', workItemKey, ownerName, dueOn: '2026-12-15' })
    const snapshot = { status: 'ready' as const, error: null, asked: 1, home: home({ urgentFixes: { count: 2, items: [late(60, 'NEX-7', 'Eddie Editor'), late(61, null, null)] } }) }
    expect(attentionTotal(snapshot.home)).toBe(2)
    const html = render(<NeedsAttentionView snapshot={snapshot} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />)
    expect([...html.matchAll(/data-attention="(\w+)"/g)].map(m => m[1])).toEqual(['urgentFixes'])
    expect(html).toContain(`href="/o/acme/specs/NEX/urgent-fixes/${ID(60)}"`)
    expect(html).not.toContain('<b>failed')
    const text = textOf(html)
    expect(text).toContain('NEX-7 Card payments <b>failed</b>')
    expect(text).toContain(en('specs.project.attention.specOwedBy', { name: 'Eddie Editor', date: dayWords('2026-12-15', 'en') }))
    expect(text).toContain(en('specs.project.attention.specOwed', { date: dayWords('2026-12-15', 'en') }))
  })

  test("AUTO-3: an automation's call waiting for approval: its name, the tool in words, Test run for a test's; the link opens the run; counted in the total", () => {
    const at = new Date(NOW - 5 * 60_000).toISOString()
    const call = (n: number, test: boolean, name: string) => ({ callId: ID(n), runId: ID(n + 1), automationId: ID(n + 2), automationName: name, tool: 'suggest_spec_change', test, createdAt: at, expiresAt: new Date(NOW + 6 * 864e5).toISOString() })
    const snapshot = { status: 'ready' as const, error: null, asked: 1, home: home({ automationCalls: { count: 3, items: [call(10, true, 'Review designs'), call(20, false, '<b>Nightly</b>')] } }) }
    expect(attentionTotal(snapshot.home)).toBe(3)
    expect(automationCallHref(ID(11), PLACE)).toBe(`/o/acme/specs/NEX/automations/runs/${ID(11)}`)
    const html = render(<NeedsAttentionView snapshot={snapshot} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />)
    expect([...html.matchAll(/data-attention="(\w+)"/g)].map(m => m[1])).toEqual(['automationCalls'])
    expect(html.match(/data-attention-entry="automationCall"/g)).toHaveLength(2)
    expect(html).toContain(`href="/o/acme/specs/NEX/automations/runs/${ID(11)}"`)
    expect(html).not.toContain('<b>Nightly')
    const text = textOf(html)
    expect(text).toContain(en('specs.project.attention.automationCalls'))
    expect(text).toContain('Review designs')
    expect(text).toContain('<b>Nightly</b>')
    expect(text).toMatch(/Test run · waits to: .+ · 5 minutes ago/)
    expect(text).toMatch(/(^|[^n] )Waits to: .+ · 5 minutes ago/)
    expect(text).toContain(en('specs.project.attention.more', { shown: 2, total: 3 }))
  })

  test('names that are HTML show as text', () => {
    const at = new Date(NOW).toISOString()
    const snapshot = { status: 'ready' as const, error: null, asked: 1, home: home({ blockedItems: { count: 1, items: [{ workItemId: ID(1), key: 'NEX-1', title: '<img src=x onerror=alert(1)>', blockedReason: '<b>why</b>', updatedAt: at }] } }) }
    const html = render(<NeedsAttentionView snapshot={snapshot} place={PLACE} now={NOW} locale="en" onRetry={() => {}} />)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>')
    expect(textOf(html)).toContain('<img src=x onerror=alert(1)>')
    const recent = render(<ContinueView entries={[{ kind: 'document', id: 'd', label: '<script>x</script>', href: '/o/a/specs/K/product/d', at: NOW }]} now={NOW} locale="en" />)
    expect(recent).not.toContain('<script>')
  })
})
