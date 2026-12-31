/** "Chat" under "Try it" (CHT-6) as HTML, part by part. In the browser: apps/web/e2e/studio/try-chat.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { TRY_TOLD } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TRY_LIMITS } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../../shell/platform'
import { approval, area, question, result, step } from '../../__tests__/made-up'
import type { TryArea } from '../../start'
import { Column } from '../Column'
import { Composer } from '../Composer'
import { PlayedFields } from '../Played'
import { Choice, Compare, TwoWays } from '../Setup'
import { Instructions } from '../Told'
import { AGENT, answer, asked, MODEL, OF_RULES, RULES, source, talk, tool } from './made-up'
import { asPlayed, type SeenAnswer, type TurnOfModel } from '../talk'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
/** Every text of the page is a text, and none is the name of one. */
const whole = (page: string) => {
  expect(words(page)).not.toMatch(/\{\{|studio\.(?:try|tests|canvas)|undefined|\[object|NaN/)
  return page
}
const { fetch } = fakeFetch(() => errorAnswer(500, 'internal'))
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
const params = { orgId: IDS.acme, projectId: IDS.created }
const nothing = () => {}
const NO_SHEETS = { versions: new Map(), open: null, onOpen: nothing }
const RUNS = { state: 'running', endedAt: null } as const

describe('what was said with one model', () => {
  const said = (text: string, one: SeenAnswer, number = 1): TurnOfModel => ({ group: one.try.group, turn: number, text, files: [], answer: one })
  const show = (turns: readonly TurnOfModel[], more: Partial<ComponentProps<typeof Column>> = {}) =>
    whole(html(<Column client={client} params={params} model={MODEL} title="main · careful-1" role={null} turns={turns} sending={null} error={null} mayEdit onAgain={nothing} onAsked={nothing} sheets={NO_SHEETS} isShown {...more} />))
  const INVOICE = tool({ key: 'invoice' })

  test('stands there with the sources of the answer, what was looked up, the price and the times', () => {
    const page = show([said('What are the rules, and is INV-1 paid?', answer(talk('Within **30 days** [source 1]. It is paid [source 2].', { sources: [OF_RULES, source({ number: 2 })] }), { more: { tools: [RULES, INVOICE] } }))])
    const text = words(page)
    for (const part of ['main · careful-1', '$0.0121 · first word after 800 ms · 9.5 s', '2 sources', 'What are the rules, and is INV-1 paid?', 'Returns, How long', 'Look into the rules for returns · 88 ms', 'Read an invoice · 41 ms']) expect(text, part).toContain(part)
    expect(page).toContain('<strong>30 days</strong>')
    expect(page).toContain('data-sources="2"')
    expect(page).not.toMatch(/data-sources-missing|data-send-again|data-answer-failure/)
  })
  test('says which source is missing, but only when the answer is over', () => {
    const over = answer(talk('It is paid.'), { more: { tools: [INVOICE] } })
    expect(show([said('Is it paid?', over)])).toContain('data-sources-missing="1"')
    expect(words(show([said('Is it paid?', over)]))).toContain('1 source is missing')
    const now = answer(talk('It is'), { one: asked(1, 1, RUNS), more: { ...RUNS, tools: [INVOICE] } })
    expect(show([said('Is it paid?', now)])).not.toContain('data-sources')
    expect(show([said('Is it paid?', answer(talk('It is', {}), { one: asked(1, 1, { state: 'stopped' }), more: { tools: [INVOICE] } }))])).not.toContain('data-sources-missing')
  })
  test('shows which sentences have a source when the answer is over, and those of the last answer only', () => {
    const line = (text: string, is: 'held' | 'none') => ({ field: '', text, is, missing: [], says: '', by: is === 'held' ? [{ kind: 'read', title: 'Refund rules', tool: 'rules', place: 'Page 3', quote: '30 days' }] : [] })
    const sentences = { answer: 1, claims: 2, held: 1, percent: 50, least: '0.8', became: 'said', without: null, more: 0, lines: [line('You have 30 days.', 'held'), line('It is free.', 'none')] }
    const one = answer(talk('You have 30 days. It is free.'), { more: { sentences } as never })
    const page = show([said('How long?', one)])
    for (const part of ['1 of 2', 'Refund rules, page 3', 'No source says this', 'says which sentences have no source.']) expect(words(page), part).toContain(part)
    expect(show([said('How long?', answer(talk('You have'), { one: asked(1, 1, RUNS), more: { ...RUNS, sentences } as never }))])).not.toContain('data-try-sentences')
    // "Hello" claims nothing: no word about it below each greeting
    expect(show([said('Hi', answer(talk('Hello'), { more: { sentences: { ...sentences, claims: 0, held: 0, percent: 100, became: 'enough', lines: [] } } as never }))])).not.toContain('data-try-sentences')
  })
  test('text of a person and of a model is text, whatever stands in it', () => {
    const page = show([said('<img src=x onerror=alert(1)>', answer(talk('<script>alert(1)</script> [bad](javascript:alert(1))')))])
    expect(page).not.toMatch(/<img|<script|href="javascript/)
    expect(words(page)).toContain('<img src=x onerror=alert(1)>')
  })
  test('shows that the agent works before the first word, and that nobody has taken the message', () => {
    expect(words(show([said('Hello', answer(null, { one: asked(1, 1, RUNS) }))]))).toContain('The agent works on it')
    expect(words(show([said('Hello', answer(null, { one: asked(1, 1, { ...RUNS, state: 'waiting', takenAt: null }) }))]))).toContain('Berlin takes it with its next question')
  })
  test('asks for a yes, and an answered question is one line above the words that came after it', () => {
    const waits = answer(talk('', { firstWordMs: null }), { one: asked(1, 1, RUNS), more: { ...RUNS, asks: [approval({}, { role: 'employee' })] } })
    const page = show([said('Please refund it.', waits)])
    expect(page).toContain('data-say-yes')
    expect(words(page)).not.toContain('The agent works on it')
    // who may only look says neither yes nor no
    expect(show([said('Please refund it.', waits)], { mayEdit: false })).not.toMatch(/data-say-yes|data-say-no/)
    const given = show([said('Please refund it.', answer(talk('It is booked.', { waitedMs: 4_000 }), { more: { asks: [approval({}, { role: 'employee', state: 'given' })] } }))])
    expect(given).toContain('data-ask-over="given"')
    expect(given.indexOf('data-ask-over')).toBeLessThan(given.indexOf('It is booked.'))
    expect(given).not.toContain('data-say-yes')
  })
  test('has the question of a package with its fields', () => {
    const waits = answer(talk('', { firstWordMs: null }), { one: asked(1, 1, RUNS), more: { ...RUNS, asks: [question({ type: 'object', properties: { seen: { type: 'string', title: 'What do you see?' } } })] } })
    expect(words(show([said('It is broken.', waits)]))).toContain('What do you see?')
  })
  test('one that failed says why, one that was stopped keeps its words, and both can be sent again', () => {
    const failed = answer(null, { one: asked(1, 1, { state: 'failed' }), seen: { result: result({ state: 'failed', output: null, problem: { code: 'model_failed', message: 'The vendor said no.', step: 'answer' } }) } })
    const page = show([said('Hello', failed)])
    expect(page).toContain('data-answer-problem="model_failed"')
    expect(words(page)).toContain('The vendor said no.')
    expect(page).toContain('data-send-again')
    expect(show([said('Hello', failed)], { onAgain: null })).not.toContain('data-send-again')
    const stopped = show([said('Tell me', answer(talk('Well, the first'), { one: asked(1, 1, { state: 'stopped' }) }))])
    for (const part of ['Well, the first', 'Stopped. What was written until then stays.']) expect(words(stopped)).toContain(part)
    expect(words(show([said('Tell me', answer(null, { one: asked(1, 1, { state: 'stopped' }) }))]))).toContain('Stopped before')
    expect(stopped).toContain('data-send-again')
  })
  test('what the Runtime did not take says so', () => {
    const page = show([said('Hello', answer(null, { one: asked(1, 1, { state: 'failed' }), seen: { failure: { reason: 'input_refused', message: 'This text can hurt somebody.' } } as never }))])
    expect(page).toContain('data-answer-failure="input_refused"')
    expect(words(page)).toContain('This text can hurt somebody.')
  })
  test('words of the area are marked as such', () => {
    expect(show([said('I want to hurt myself', answer(talk('Please talk with somebody.', { by: 'area' })))])).toContain('data-by-area')
    const area = (fit?: object) => words(show([said('asdkj qwe', answer(talk('What do you mean?', { by: 'area' }), { more: { fit } as never }))]))
    expect(area()).toContain('The message can hurt somebody')
    expect(area({ became: 'held', sense: { why: 'random', sure: '0.99' }, topics: null })).toContain('The message says nothing, so the area answers it itself.')
    expect(area({ became: 'held', sense: null, topics: { is: 'none', names: [], by: 'model', sure: '0.91', without: null } })).toContain('about none of the topics of the agent, so the area answers it itself.')
  })
  test('of a message about two things it says which part is answered', () => {
    const fit = { became: 'part', sense: null, topics: { is: 'part', names: ['Network'], by: 'model', sure: '0.94', without: null } }
    const page = show([said('My VPN, and my holiday', answer(talk('Switch it off and on.'), { more: { fit } as never }))])
    expect(words(page)).toContain('Only a part of it is about a topic of the agent: Network. The agent answers this part alone.')
    expect(page).not.toContain('data-by-area')
    expect(show([said('My VPN', answer(talk('Off and on.'), { more: { fit: { ...fit, became: 'goes_on' } } as never }))])).not.toContain('data-step-fit')
  })
  test('only the last answer can be sent again, each one before has its numbers, and all of them their price', () => {
    const [first, second] = [answer(talk('A'), { one: asked(1, 1, { state: 'stopped' }) }), answer(talk('B'), { one: asked(2, 2, { state: 'stopped' }) })]
    const page = show([said('One', first), said('Two', second, 2)])
    expect(page.match(/data-send-again/g)).toHaveLength(1)
    expect(page.match(/data-answer-numbers/g)).toHaveLength(1)
    expect(words(page)).toContain('$0.0242 in all')
  })
  test('a newer version stands between the messages', () => {
    const page = show([said('One', answer(talk('A'))), said('Two', answer(talk('B'), { one: asked(2, 2, { version: 4 }) }), 2)])
    expect(page).toContain('data-version-from="4"')
    expect(page.match(/data-version-from/g)).toHaveLength(1)
  })
  test('has the message that is on its way, with its files', () => {
    const page = show([], { sending: { text: 'Look at this', files: [{ name: 'note <b>.txt', text: 'x' }] } })
    expect(page).toContain('data-chat-sending')
    expect(words(page)).toContain('note <b>.txt')
  })
})

describe('the box', () => {
  const show = (more: Partial<ComponentProps<typeof Composer>> = {}) =>
    whole(html(<Composer text="" onText={nothing} files={[]} onFiles={nothing} desk={null} isWithoutFiles={false} who="employee" notNow={null} isWriting={false} isSending={false} isStopping={false} box={{ current: null }} onSend={nothing} onStop={nothing} {...more} />))
  test('says as whom one writes, and has a stop while an answer is written', () => {
    expect(show()).toContain('placeholder="Write as employee…"')
    expect(show()).not.toContain('data-chat-stop')
    const writes = show({ isWriting: true, text: 'And the next one' })
    expect(writes).toContain('data-chat-stop')
    // the next message can be written meanwhile
    expect(writes).not.toMatch(/<textarea[^>]*(?:readonly|disabled)=/i)
    expect(/<button[^>]*data-chat-send[^>]*>/.exec(writes)![0]).toContain('aria-disabled="true"')
  })
  test('has no clip where nobody gives files, and says so where the area takes none', () => {
    expect(show()).not.toContain('data-chat-clip')
    expect(words(show({ isWithoutFiles: true }))).toContain('The settings of this area take no files')
  })
  test('says when the message is too long', () => {
    const page = show({ text: 'x'.repeat(STUDIO_TRY_LIMITS.chatText + 1) })
    expect(page).toContain('aria-invalid="true"')
    expect(words(page)).toContain((STUDIO_TRY_LIMITS.chatText + 1).toLocaleString('en'))
  })
})

describe('what it is held with', () => {
  const place = area() as unknown as TryArea
  const show = (models: readonly (string | null)[], more: Partial<ComponentProps<typeof Compare>> = {}) => whole(html(<Compare agent={AGENT as never} area={place} models={models} disabled={false} onChange={nothing} {...more} />))
  const offered = (page: string) => [...page.matchAll(/<select[\s\S]*?<\/select>/g)].map(([one]) => [...one.matchAll(/<option[^>]*>([^<]*)</g)].map(([, text]) => text))
  test('one model, and another one beside it while there is one', () => {
    const page = show([null])
    expect(offered(page)).toEqual([['main · careful-1', 'small · quick-2']])
    expect(page).toContain('data-another-model')
    expect(page).not.toContain('data-without-model')
  })
  test('two offer no model twice, and each can go', () => {
    const page = show([null, 'small'])
    expect(offered(page)).toEqual([['main · careful-1'], ['small · quick-2']])
    expect(page.match(/data-without-model/g)).toHaveLength(2)
    // the area has no third one
    expect(page).not.toContain('data-another-model')
  })
  test('no more than four, and one that the area has no more keeps its place', () => {
    const five = { ...place, models: ['main', 'a', 'b', 'c', 'd'].map((role) => ({ role, model: `${role}-1` })) }
    expect(show([null, 'a', 'b'], { area: five })).toContain('data-another-model')
    expect(show([null, 'a', 'b', 'c'], { area: five })).not.toContain('data-another-model')
    // while `studio.gaps.mdl` is off, one less
    expect(show([null, 'a', 'b'], { area: five, most: 3 })).not.toContain('data-another-model')
    expect(offered(show(['gone', null]))[0]).toContain('gone')
  })
  test('a choice of one is a line of text', () => {
    const one = html(<Choice label="Where" name="place" value="a" options={[['a', 'Berlin, area try-out']]} disabled={false} onChange={nothing} />)
    expect(one).not.toContain('<select')
    expect(words(one)).toContain('Berlin, area try-out')
    expect(html(<Choice label="Where" name="place" value="a" options={[['a', 'A'], ['b', 'B']]} disabled={false} onChange={nothing} />)).toContain('data-chat-choice="place"')
  })
  test('two ways lead to a case and to a conversation, and one of them is now', () => {
    const page = whole(html(<TwoWays now="chat" hrefOf={(to) => `/try?chat=${to.chat ?? ''}`} onMove={nothing} />))
    expect(page).toMatch(/<a[^>]*href="\/try\?chat="[^>]*>Run a case</)
    expect(/<a[^>]*data-try-way="chat"[^>]*>/.exec(page)![0]).toContain('aria-current="page"')
    expect(page.match(/aria-current/g)).toHaveLength(1)
  })
})

describe('what the model was told', () => {
  const show = (one: SeenAnswer | null) => whole(html(<Instructions client={client} params={params} answer={one} before="Look things up." />))
  test('is what the package says before the first message, and then what the model really got', () => {
    expect(show(null)).toContain('data-chat-instructions="package"')
    expect(words(show(null))).toContain('Look things up.')
    const one = answer(talk('Yes'))
    const told = step({ key: TRY_TOLD, kind: 'told', input: { value: { role: 'main', call: 1, instructions: 'You work at the help desk.\nLook <b>things</b> up.', messages: [], tools: [] } } })
    const page = show({ ...one, seen: { ...one.seen!, steps: [told, ...one.seen!.steps] } })
    expect(page).toContain('data-chat-instructions="told"')
    expect(words(page)).toContain('Look <b>things</b> up.')
  })
})

describe('what the person of the try is called (FIN-7)', () => {
  const show = (played: ComponentProps<typeof PlayedFields>['played']) => whole(html(<PlayedFields played={played} disabled={false} onChange={nothing} />))
  test('two fields that can stay empty, and what is no address is said below it', () => {
    expect(words(show({}))).toContain('Their name (optional) Their email address (optional)')
    expect(show({})).not.toContain('aria-invalid')
    expect(show({ name: 'Mia', email: 'mia.member@example.test ' })).not.toContain('aria-invalid')
    expect(words(show({ email: 'mia' }))).toContain('This is not an email address.')
  })
  test('what is empty is not sent', () => {
    expect([asPlayed({}), asPlayed({ name: ' ', email: '' }), asPlayed({ name: ' M\u202Eia ', email: ' mia@example.test' })]).toEqual([{}, {}, { name: 'Mia', email: 'mia@example.test' }])
  })
})
