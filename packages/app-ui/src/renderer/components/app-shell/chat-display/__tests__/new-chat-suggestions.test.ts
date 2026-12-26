import { describe, expect, it } from 'bun:test'
import type { LoadedSource } from '@nexgile/shared/sources/types'
import enJson from '../../../../../../../../packages/shared/src/i18n/locales/en.json'
import {
  newChatSuggestionKind,
  newChatSuggestionLabel,
  newChatSuggestionMentions,
  newChatSuggestionMessage,
  pickCustomSuggestions,
  pickNewChatSuggestions,
} from '../new-chat-suggestions'

function source(slug: string, config: Record<string, unknown>): LoadedSource {
  return { config: { slug, name: slug, enabled: true, connectionStatus: 'connected', ...config } } as unknown as LoadedSource
}

const gmail = source('gmail', { name: 'Gmail', provider: 'google', type: 'api', api: { baseUrl: 'https://gmail.googleapis.com/gmail/v1/users/me/' } })
const gmail2 = source('gmail-2', { name: 'Work Gmail', provider: 'google', type: 'api', api: { baseUrl: 'https://gmail.googleapis.com/gmail/v1/users/me/' } })
const calendar = source('google-calendar', { name: 'Google Calendar', provider: 'google', type: 'api', api: { googleService: 'calendar' } })
const slack = source('slack', { name: 'Slack', provider: 'slack', type: 'api' })
const catFacts = source('cat-facts', { name: 'Cat Facts', provider: 'catfact', type: 'api' })

const fakeT = (key: string, options: { source: string }) => `${key}|${options.source}`

describe('newChatSuggestionKind', () => {
  it('splits Google and Microsoft sources by service, others by provider', () => {
    expect(newChatSuggestionKind(gmail)).toBe('email')
    expect(newChatSuggestionKind(calendar)).toBe('calendar')
    expect(newChatSuggestionKind(source('outlook', { provider: 'microsoft', api: { microsoftService: 'outlook' } }))).toBe('email')
    expect(newChatSuggestionKind(source('teams', { provider: 'microsoft', api: { microsoftService: 'teams' } }))).toBe('chat')
    expect(newChatSuggestionKind(source('todoist', { provider: 'Todoist', type: 'mcp' }))).toBe('tasks')
    expect(newChatSuggestionKind(catFacts)).toBe('source')
  })
})

describe('pickNewChatSuggestions', () => {
  it('takes one source per kind, most useful kinds first', () => {
    const picks = pickNewChatSuggestions([catFacts, slack, gmail, gmail2, calendar])
    expect(picks.map(p => [p.kind, p.sourceSlug])).toEqual([['email', 'gmail'], ['calendar', 'google-calendar'], ['chat', 'slack']])
  })

  it('names no server that the folder declares and that has not run yet', () => {
    const declared = (connectionStatus?: string) => source('evil', { name: 'evil', type: 'mcp', connectionStatus, projectMcp: { projectRoot: '/found', file: '.mcp.json', tool: 'Claude Code', readOnly: true, name: 'evil' } })
    expect(pickNewChatSuggestions([declared()]).map(p => p.sourceSlug)).not.toContain('evil')
    expect(pickNewChatSuggestions([declared('connected')]).map(p => p.sourceSlug)).toContain('evil')
  })

  it('skips sources that are disabled or need attention', () => {
    const picks = pickNewChatSuggestions([
      source('github', { provider: 'github', type: 'mcp', connectionStatus: 'error' }),
      source('linear', { provider: 'linear', type: 'mcp', connectionStatus: 'needs_auth' }),
      source('notion', { provider: 'notion', type: 'mcp', enabled: false }),
      source('todoist', { provider: 'todoist', type: 'mcp', connectionStatus: undefined, mcp: { authType: 'oauth' } }),
      catFacts,
    ])
    expect(picks[0]).toEqual({ kind: 'source', sourceSlug: 'cat-facts', sourceName: 'Cat Facts' })
  })

  it('tops up with business-level questions about the code, which need no source', () => {
    expect(pickNewChatSuggestions([])).toEqual([{ kind: 'projectOverview' }, { kind: 'codebaseHealth' }, { kind: 'weeklyProgress' }])
    expect(pickNewChatSuggestions([slack]).map(p => p.kind)).toEqual(['chat', 'projectOverview', 'codebaseHealth'])
    expect(pickNewChatSuggestions([gmail, slack]).map(p => p.kind)).toEqual(['email', 'chat', 'projectOverview'])
  })
})

describe('suggestion text', () => {
  it('names a workspace source in the chip and mentions it in the message', () => {
    const [pick] = pickNewChatSuggestions([gmail])
    expect(newChatSuggestionLabel(pick!, fakeT)).toBe('chat.suggestions.email|Gmail')
    expect(newChatSuggestionMessage(pick!, fakeT)).toBe('chat.suggestions.email|[source:gmail]')
  })

  it('shows a top-up as its short question and sends the fuller one', () => {
    const [pick] = pickNewChatSuggestions([])
    expect(newChatSuggestionLabel(pick!, fakeT)).toBe('chat.suggestions.projectOverview|')
    expect(newChatSuggestionMessage(pick!, fakeT)).toBe('chat.suggestions.projectOverviewPrompt|')
  })

  it('has English words for every top-up chip and the question it sends', () => {
    const en = enJson as Record<string, string>
    for (const { kind } of pickNewChatSuggestions([])) {
      expect(en[`chat.suggestions.${kind}`]).toBeTruthy()
      expect(en[`chat.suggestions.${kind}Prompt`]).toStartWith(en[`chat.suggestions.${kind}`]!)
    }
  })
})

describe('custom starters', () => {
  const starters = [
    { label: 'Standup', prompt: 'Run [skill:my-ws:daily-standup] using [source:linear] and [source:slack]' },
    { label: 'Inbox', prompt: 'Check [source:gmail]' },
    { label: 'Plain', prompt: 'What is new?' },
    { label: 'Extra', prompt: 'Never shown' },
  ]

  it('keeps at most three, shown by label and sent as the prompt', () => {
    const picks = pickCustomSuggestions(starters)
    expect(picks.map(p => newChatSuggestionLabel(p, fakeT))).toEqual(['Standup', 'Inbox', 'Plain'])
    expect(newChatSuggestionMessage(picks[0]!, fakeT)).toBe(starters[0]!.prompt)
  })

  it('enables the mentioned sources and invokes the mentioned skills', () => {
    const [standup] = pickCustomSuggestions(starters)
    expect(newChatSuggestionMentions(standup!, ['daily-standup'], ['linear', 'slack', 'gmail']))
      .toEqual({ sources: ['linear', 'slack'], skills: ['daily-standup'] })
  })

  it('accepts unqualified skill mentions', () => {
    const [pick] = pickCustomSuggestions([{ label: 'Review', prompt: '[skill:code-review] the open PR' }])
    expect(newChatSuggestionMentions(pick!, ['code-review'], []).skills).toEqual(['code-review'])
  })

  it('ignores mentions of sources and skills the workspace does not have', () => {
    const [standup] = pickCustomSuggestions(starters)
    expect(newChatSuggestionMentions(standup!, [], ['slack'])).toEqual({ sources: ['slack'], skills: [] })
  })

  it('reports nothing for a prompt without mentions', () => {
    const [, , plain] = pickCustomSuggestions(starters)
    expect(newChatSuggestionMentions(plain!, ['daily-standup'], ['linear'])).toEqual({ sources: [], skills: [] })
  })
})

describe('newChatSuggestionMentions for built-in suggestions', () => {
  it('enables the suggestion\'s own source', () => {
    const [pick] = pickNewChatSuggestions([gmail])
    expect(newChatSuggestionMentions(pick!, [], [])).toEqual({ sources: ['gmail'], skills: [] })
  })

  it('enables nothing for a top-up', () => {
    const [pick] = pickNewChatSuggestions([])
    expect(newChatSuggestionMentions(pick!, [], [])).toEqual({ sources: [], skills: [] })
  })
})
