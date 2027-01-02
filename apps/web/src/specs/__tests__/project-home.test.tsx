/**
 * ACC-3.2: the project home's blocks without a browser: this browser's list of what the person opened (kept per
 * person and project, newest first, each thing once, at most 20; what is not the module's own is dropped), the prompt
 * chips and what each puts in the agent drawer, what the question box does with
 * the project's chat (sent at once, or put in the drawer's box), and the blocks as they render, empty or full.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, PROJECT_HOME_PROMPTS, type AgentChatMessageContext } from '@nexgile/platform-client'
import {
  knownPrompts,
  promptHref,
  PROMPT_WORDS,
} from '../home/home-model'
import { askFromHome, sendsAtOnce, type HomeAgent } from '../home/ask-from-home'
import { lastFilled } from '../agent/chat/last-filled'
import { NOT_READY_PROBLEMS } from '../agent/model'
import { HomeAsk } from '../home/ProjectHomeBlocks'
import { forgetRecentHref, readRecent, RECENT_KEPT, RECENT_LABEL_MAX, recentKey, recordRecent, type RecentEntry } from '../home/recent'
import { en, render, textOf } from './fixtures'

const PLACE = { orgSlug: 'acme', projectKey: 'NEX' }
const SCOPE = { userId: 'u-1', orgId: 'o-1', projectId: 'p-1' }
const NOW = Date.parse('2026-12-19T12:00:00.000Z')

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

type Held = ReturnType<HomeAgent['chat']['snapshot']>
const PROBLEM = (key: string): Held['problem'] => ({ key })

/** A chat store and drawer that record what the home did with them. `hasBox`: the agent has an AI connection. */
function fakeAgent({ sendAnswers = true, hasBox = true, problem = null, typesOn = '', ...over }: Partial<{ busy: boolean; references: unknown[]; skill: unknown; draft: string; sendAnswers: boolean; hasBox: boolean; problem: Held['problem']; typesOn: string }> = {}) {
  const calls: string[] = []
  const sent: Array<{ context?: AgentChatMessageContext | null }> = []
  const held = { busy: false, references: [], skill: null, draft: '', problem: null, ...over } as unknown as Held & { draft: string }
  const agent: HomeAgent = {
    chat: {
      snapshot: () => held,
      open: async (chatId) => void calls.push(`open:${chatId}`),
      setDraft: (text) => {
        held.draft = text
        calls.push(`draft:${text}`)
      },
      send: async (opts) => {
        calls.push('send')
        sent.push(opts ?? {})
        held.draft = sendAnswers ? typesOn : held.draft + typesOn
        held.problem = problem
        return sendAnswers
      },
    },
    box: 'o-1:p-1:',
    mayBeAsked: async () => hasBox,
    openDrawer: () => void calls.push('drawer'),
    context: () => ({ kind: 'page', page: 'specs' }),
  }
  return { agent, calls, sent, held }
}

describe('the question box with the project\'s chat', () => {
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
    const { agent, calls, held } = fakeAgent({ sendAnswers: false, problem: PROBLEM('specs.agent.errors.generic') })
    expect(await askFromHome(agent, 'Hello')).toBe('filled')
    expect(calls).toEqual(['open:null', 'draft:Hello', 'drawer', 'send'])
    expect(held.draft).toBe('Hello')
  })

  test('no AI connection: the drawer shows the card that sets it up and no box, so the question stays in the home\'s box, and what stands in the drawer\'s stays there', async () => {
    const { agent, calls, held } = fakeAgent({ hasBox: false, draft: 'Is the limit per day' })
    expect(await askFromHome(agent, 'Hello')).toBe('kept')
    expect(calls).toEqual(['open:null', 'drawer'])
    expect(held.draft).toBe('Is the limit per day')
  })

  test('the connection goes away while the question is sent: it stays in the home\'s box, once, and words typed on in the drawer stay there', async () => {
    for (const key of NOT_READY_PROBLEMS) {
      const { agent, held } = fakeAgent({ sendAnswers: false, problem: PROBLEM(key), typesOn: ' and bye' })
      expect(await askFromHome(agent, 'Hello')).toBe('kept')
      expect(held.draft).toBe(' and bye')
    }
  })

  test('a question with signs for the direction in it, as they come with copied words, goes at once as well, and stays once when it is refused', async () => {
    const asked = 'What does \u2068سلة\u2069 need?'
    expect(await askFromHome(fakeAgent().agent, asked)).toBe('sent')
    const { agent, held } = fakeAgent({ sendAnswers: false, problem: PROBLEM('specs.agent.errors.agentNotReady') })
    expect(await askFromHome(agent, asked)).toBe('kept')
    expect(held.draft).toBe('')
  })

  test('words that somebody began in the drawer stay below the question, and nothing goes before they have seen it', async () => {
    const { agent, calls } = fakeAgent({ draft: 'Is the limit per day' })
    expect(await askFromHome(agent, 'Hello')).toBe('filled')
    expect(calls).toEqual(['open:null', 'draft:Hello\n\nIs the limit per day', 'drawer'])
    // a question that is the beginning of those words is a question too
    const short = fakeAgent({ draft: 'Is the limit per day' })
    expect(await askFromHome(short.agent, 'Is')).toBe('filled')
    expect(short.held.draft).toBe('Is\n\nIs the limit per day')
  })

  test('what a button put into the drawer\'s box gives way, unless somebody wrote something to it', async () => {
    lastFilled.set('o-1:p-1:', { request: 'Show me around', skillId: null })
    try {
      const { agent, held } = fakeAgent({ draft: 'Show me around' })
      expect(await askFromHome(agent, 'Hello')).toBe('sent')
      expect(held.draft).toBe('')
      const own = fakeAgent({ draft: 'Show me around, but only the payments' })
      expect(await askFromHome(own.agent, 'Hello')).toBe('filled')
      expect(own.held.draft).toBe('Hello\n\nShow me around, but only the payments')
    } finally {
      lastFilled.delete('o-1:p-1:')
    }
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
})
