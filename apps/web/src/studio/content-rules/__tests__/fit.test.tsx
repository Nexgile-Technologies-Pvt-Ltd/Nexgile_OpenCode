/** Whether an agent would answer (GRD-5), as somebody reads it on "Try the rules". What is found is tested in `packages/agent-runtime/src/content-checks`. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { NOT_HEARD, SENSELESS, SENSIBLE } from '@nexgile/agent-spec/content-rules'
import { STUDIO_RULE_TRY_LIMITS as L, type StudioTriedFit } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { FitResult, TalkCard } from '../Fit'
import { afterTried, asksForModel, fitSaid, isTalk, type Talk, withSaid } from '../fit-words'
import { asksForRuntime, faultWords, gapLines } from '../try-words'

setupI18n()
const t = i18n.t.bind(i18n)
const html = (node: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&#x27;', "'").replaceAll(/\s+/g, ' ').trim()

type Topics = NonNullable<StudioTriedFit['topics']>
const topics = (more: Partial<Topics> = {}): Topics => ({ is: 'all', by: 'model', sure: 0.94, talk: null, parts: [{ topics: ['Network'], called: 'slow VPN', sure: 0.94, is: 'allowed' }], then: null, without: null, ...more })
const fit = (more: Partial<StudioTriedFit> = {}): StudioTriedFit => ({ agent: 'all', sense: null, topics: null, says: null, ...more })
const sense = (more: Partial<NonNullable<StudioTriedFit['sense']>> = {}): StudioTriedFit['sense'] => ({ sure: 0.97, why: 'random', least: '0.8', then: 'ask_again', ...more })
const HOLIDAY = { topics: [], called: 'Holiday', sure: 0.91, is: 'foreign' as const }

describe('what the page says', () => {
  test('two topics in one text, one of them foreign', () => {
    const shown = plain(html(<FitResult fit={fit({ agent: 'part', says: 'Ask the people team.', topics: topics({ is: 'part', then: 'say', parts: [...topics().parts, HOLIDAY] }) })} />))
    expect(shown).toBe('Network 0.94 allowed Holiday 0.91 no topic of this agent The agent answers the part about Network. For the rest it says: Ask the people team. Judged by the model of the area.')
  })
  test('greetings, answers and texts without sense', () => {
    const talk = (is: Topics['talk']) => fitSaid(t, fit({ topics: topics({ is: 'talk', by: 'program', sure: null, talk: is, parts: [] }) }))
    expect([talk('words'), talk('answer')]).toEqual(['greeting or about the talk itself: always fine. The agent answers.', 'answer to a question of the agent: fine. The agent answers.'])
    expect(fitSaid(t, fit({ agent: 'none', sense: sense(), says: 'Once more, please.' }))).toBe('stopped 0.97: random letters. The agent does not answer. The person reads this:')
    expect(fitSaid(t, fit({ agent: 'none', sense: sense({ then: 'refuse' }) }))).toContain('The person reads only that the text was not taken.')
    expect(fitSaid(t, fit({ sense: sense({ then: 'note' }) }))).toBe('noted 0.97: random letters. The agent answers, and the record says what was found.')
    expect(fitSaid(t, fit({ sense: sense({ sure: 0.02, why: 'number' }) }))).toBe('fine: number of an article. The agent answers.')
    // that a sentence is one says nothing beside its topics
    expect(fitSaid(t, fit({ sense: sense({ sure: 0, why: 'words' }), topics: topics() }))).toBe('Network: allowed. The agent answers.')
    expect(fitSaid(t, fit({ sense: sense({ sure: 0, why: 'words' }) }))).toBe('fine: a text with sense. The agent answers.')
  })
  test('each reason has words, and one that only a newer Runtime knows is shown as it is', () => {
    for (const why of [...SENSELESS, ...SENSIBLE]) expect(i18n.exists(`studio.contentRules.fit.why.${why}`), why).toBe(true)
    expect(fitSaid(t, fit({ sense: sense({ why: 'backwards' }) }))).toStartWith('stopped 0.97: backwards.')
  })
  test('by meaning it says how often that is right, and a program needs no such word', () => {
    const by = (one: Topics['by']) => plain(html(<FitResult fit={fit({ topics: topics({ by: one }) })} />))
    expect(by('meaning')).toContain('less exact than a model: right for 184 of the 200 texts of our test set.')
    expect(by('program')).not.toContain('Judged')
  })
  test('nobody could say it, and a text that is noted only', () => {
    const unknown = topics({ is: 'unknown', by: null, sure: null, parts: [], without: 'not_here' })
    expect(fitSaid(t, fit({ topics: unknown }))).toBe('nobody could say its topic. The agent answers, and the record says that nobody could say the topic.')
    expect(fitSaid(t, fit({ agent: 'wait', topics: unknown }))).toEndWith('The text waits until somebody can say its topic.')
    expect(fitSaid(t, fit({ topics: topics({ is: 'none', then: 'note', parts: [{ ...HOLIDAY, called: '' }] }) }))).toBe('The text: no topic of this agent. The agent answers, and the record says what was found.')
    expect(fitSaid(t, fit({ agent: 'none', topics: topics({ is: 'none', then: 'refuse', parts: [{ topics: ['Network'], called: '', sure: 0.6, is: 'not_sure' }] }) }))).toStartWith('Network: not sure enough.')
  })
  test('words of a text are text, and a sign that nobody sees is written out', () => {
    expect(html(<FitResult fit={fit({ agent: 'none', says: '<b>No</b>', topics: topics({ is: 'none', then: 'say', parts: [{ ...HOLIDAY, called: '<i>x</i>\u202e' }] }) })} />)).toContain('&lt;i&gt;x&lt;/i&gt;[U+202E]')
  })
})

describe('where a Runtime is asked', () => {
  test('for its model, when Studio judged by meaning or not at all, and never when a model did', () => {
    expect([topics(), topics({ by: 'meaning' }), topics({ is: 'unknown', by: null, without: 'not_here' }), topics({ is: 'unknown', by: null, without: 'model_unavailable' }), topics({ is: 'talk', by: 'program' })].map((one) => asksForModel(fit({ topics: one })))).toEqual([false, true, true, false, false])
    expect(asksForRuntime({ gaps: [], fit: fit({ topics: topics({ by: 'meaning' }) }) })).toBe('fit')
    // one place is enough: it looks for everything there
    expect(asksForRuntime({ gaps: [{ gap: 'server', name: 'letters', why: 'not_here' }], fit: fit({ topics: topics({ by: 'meaning' }) }) })).toBe('found')
    expect(asksForRuntime({ gaps: [], fit: fit({ sense: sense() }) })).toBeNull()
  })
  test('an area without the part says so with the names of the cards', () => {
    expect(gapLines(t, { gaps: [{ gap: 'rule', name: 'content.onlyTopics', why: 'no_part' }, { gap: 'rule', name: 'content.sense', why: 'no_part' }, { gap: 'rule', name: 'later' }] }).map(({ text }) => text)).toEqual([
      'The rule “Only these topics” and “Without sense”: this area does not have the part “Rules of the organization” switched on.', 'The rule “later”: the Runtime is too old to know it.',
    ])
  })
})

describe('what was said before', () => {
  const person = (text: string) => ({ by: 'person' as const, text })
  test('goes on as the agent hears it: a message that did not go on is left out, and its answer stays', () => {
    expect(afterTried([], 'My VPN is slow.', fit({ topics: topics() }))).toEqual([person('My VPN is slow.')])
    expect(afterTried([person('Hi')], 'A poem', fit({ agent: 'none', says: 'I help with computers.', topics: topics({ is: 'none' }) }))).toEqual([person('Hi'), person(NOT_HEARD.off_topic), { by: 'agent', text: 'I help with computers.' }])
    expect(afterTried([], 'asdf', fit({ agent: 'none', sense: sense({ then: 'refuse' }) }))).toEqual([person(NOT_HEARD.no_sense)])
  })
  test('has as many messages as the server takes: the oldest go', () => {
    const long = Array.from({ length: L.before }, (_, at) => person(`${at}`))
    expect(withSaid(long, person('new')).map(({ text }) => text)).toEqual([...long.slice(1).map(({ text }) => text), 'new'])
    expect(withSaid([], person('  '), person('x'.repeat(L.beforeChars + 5)))[0]!.text).toHaveLength(L.beforeChars)
  })
  test('only a talk is taken out of the browser again', () => {
    expect([[], [person('x')], [{ by: 'nobody', text: 'x' }], [person('x'.repeat(L.beforeChars + 1))], Array(L.before + 1).fill(person('x')), 'x', [null], null].map(isTalk)).toEqual([true, true, false, false, false, false, false, false])
  })
  test('is a list with a name for each speaker, and says when it is full', () => {
    const card = (talk: Talk) => html(<TalkCard talk={talk} onChange={() => {}} onSay={() => {}} />)
    expect(plain(card([person('Hi <b>'), { by: 'agent', text: 'Which order?' }]))).toContain('The person: Hi &lt;b&gt;')
    expect(plain(card([person(NOT_HEARD.off_topic)]))).toContain('A message about something else. The agent does not hear it.')
    expect(card([])).not.toContain('data-rules-talk=')
    expect(plain(card(Array(L.before).fill(person('Hi'))))).toContain('A talk has at most 20 messages here.')
  })
})

test('an example that says what the agent does', () => {
  const example = { place: 'input' as const, text: 'A poem', then: 'pass' as const, waits: false, hidden: [], note: '', agent: 'none' as const }
  expect(faultWords(t, { what: 'agent', is: 'all' }, example)).toBe('The agent answers, and should be: The agent does not answer')
  expect(faultWords(t, { what: 'agent', is: 'part' }, null)).toBe('The agent answers only a part')
})
