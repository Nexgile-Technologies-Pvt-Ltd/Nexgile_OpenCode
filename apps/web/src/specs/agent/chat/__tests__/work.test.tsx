/** TIM-1: an answer that writes for longer than one turn: what its card says, the mark on the page, why it ended, and what a screen reader hears. */
import { afterEach, describe, expect, test } from 'bun:test'
import type { AgentChatMessage, AgentChatProposal, AgentChatWork, AgentWorkEnd, AgentWrittenPage, MySetupHandover } from '@nexgile/platform-client'
import { AGENT_WORK_ENDS } from '@nexgile/platform-client'
import { en as t, render, textOf } from '../../../__tests__/fixtures'
import { HandedOrg } from '../../../../shell/OrgRoute'
import { AskAgentView, liveWords } from '../AskAgentPanel'
import { setPartOpen } from '../open-parts'
import { endedEarly, hereWords, howFar, isNothingWritten, lineWithCount, minuteWords, pagesAtEnd, pagesShown, pageWrittenHere, sinceWords, workNow } from '../work'
import { answer, ANSWER, at, PLACE, START, todo } from './progress-fixtures'

const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const page = (written: number, planned: number, over: Partial<AgentWrittenPage> = {}): AgentWrittenPage => ({
  title: 'Failed payment retry', documentId: null, proposalId: 'p1', unit: 'requirements', written, planned, left: Array.from({ length: planned - written }, (_, i) => `Requirement ${written + i + 1}`), ...over,
})
const work = (over: Partial<AgentChatWork> = {}): AgentChatWork => ({ part: 1, startedAt: at(0), until: at(3600), costUsd: 0.42, maxCostUsd: 10, pages: [page(9, 14)], ...over })
const ended = (endedWhy: AgentWorkEnd, over: Partial<AgentChatWork> = {}, message: Partial<AgentChatMessage> = {}) =>
  answer({ status: endedWhy === 'stopped' ? 'canceled' : 'done', text: 'Here it is.', finishedAt: at(700), work: work({ endedWhy, ...over }), ...message })
const card: AgentChatProposal = { id: 'p1', kind: 'document', summary: 'Failed payment retry', documentType: 'spec', title: 'Failed payment retry', markdown: '# Failed payment retry', applied: null } as unknown as AgentChatProposal

/** `isAdmin`: the person looks after the organisation Acme, and may connect its AI. */
function chat(message: AgentChatMessage, { isAdmin = false, after = [] as AgentChatMessage[] } = {}) {
  const view = (
    <AskAgentView
      state={{ chats: [], chatId: message.chatId, messages: [message, ...after], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [] }}
      place={PLACE} locale="en" confirmingDelete={null} progress={{ steps: {}, onRead: () => {}, onGoOn: () => {}, onGoOnWork: () => {}, onStop: () => {}, connectingAgain: false }}
      onOpen={() => {}} onDraft={() => {}} onSend={() => {}} onCancel={() => {}} onAskDelete={() => {}} onDelete={() => {}} onApply={() => {}} onAskAgain={() => {}} onTell={() => {}}
    />
  )
  return render(isAdmin ? <HandedOrg handover={{ orgId: 'o', slug: 'acme', orgName: 'Acme', step: 'limits' } as unknown as MySetupHandover}>{view}</HandedOrg> : view)
}
const words = (html: string) => textOf(html).replace(/\s+/g, ' ')

afterEach(() => {
  for (const part of ['answer', 'steps', 'done'] as const) setPartOpen(ANSWER, part, false)
})

describe('the words', () => {
  test('for how long: whole minutes, and "Works" until it wrote something', () => {
    const since = (seconds: number, over: Partial<AgentChatWork> = {}, message = answer()) => sinceWords(message, work(over), START + seconds * 1000, t)
    expect(since(11 * 60 + 59)).toBe('Writes for 11 minutes')
    expect(since(60)).toBe('Writes for 1 minute')
    expect(since(59)).toBe('Writes for less than a minute')
    expect(since(-5)).toBe('Writes for less than a minute')
    expect(since(60 * 60)).toBe('Writes for 60 minutes')
    expect(since(120, { pages: [] })).toBe('Works for 2 minutes')
    expect(since(120, { pages: [] }, answer({ proposals: [card] }))).toBe('Writes for 2 minutes')
  })

  test('how far a page is, by what is counted in it', () => {
    expect(howFar(page(9, 14), t)).toBe('9 of 14 requirements')
    expect(howFar(page(14, 14), t)).toBe('14 requirements')
    expect(howFar(page(1, 1), t)).toBe('1 requirement')
    expect(howFar(page(0, 3, { unit: 'parts' }), t)).toBe('0 of 3 parts')
    expect(howFar(page(0, 0), t)).toBeNull()
    expect(hereWords(page(9, 14), t)).toBe('The agent writes here, 9 of 14 requirements')
    expect(hereWords(page(0, 0), t)).toBe('The agent writes here')
  })

  test('the count stands behind the line that writes, when there is one page and such a line', () => {
    const lines = (words: string, state: 'doing' | 'open' = 'doing') => ({ lines: [{ id: 't1', words: 'Read the handbook', state: 'done' as const }, { id: 't2', words, state }], more: 0 })
    expect(lineWithCount(lines('Write them'), [page(9, 14)])).toEqual({ id: 't2', written: 9, planned: 14 })
    expect(lineWithCount(lines('Read the code'), [page(9, 14)])).toBeNull()
    expect(lineWithCount(lines('Write them', 'open'), [page(9, 14)])).toBeNull()
    expect(lineWithCount(lines('Write them'), [page(9, 14), page(1, 2)])).toBeNull()
    expect(lineWithCount(lines('Write them'), [page(14, 14)])).toBeNull()
    expect(lineWithCount(null, [page(9, 14)])).toBeNull()
  })

  test('of many pages the finished ones are one line', () => {
    const many = [page(3, 3), page(4, 4), page(1, 2, { title: 'C' }), page(0, 2, { title: 'D' }), page(0, 0, { title: 'E' }), page(0, 5, { title: 'F' })]
    expect(pagesShown(many)).toEqual({ finished: 2, shown: many.slice(2, 5), more: 1 })
    expect(pagesShown(many.slice(0, 3))).toEqual({ finished: 0, shown: many.slice(0, 3), more: 0 })
  })

  test('at the end: what is there and what is missing by name, at most five names', () => {
    expect(pagesAtEnd(work({ pages: [page(1, 3)] }), t, 'en')).toEqual(['Failed payment retry: 1 of 3 requirements written. Still missing: Requirement 2 and Requirement 3.'])
    expect(pagesAtEnd(work({ pages: [page(0, 9)] }), t, 'en')[0]).toEndWith('Requirement 5, and 4 more.')
    expect(pagesAtEnd(work({ pages: [page(3, 3)] }), t, 'en')).toEqual(['Failed payment retry: 3 requirements written.'])
    expect(pagesAtEnd(work({ pages: [page(2, 2), page(2, 2), page(2, 2), page(1, 2, { title: 'Last' })] }), t, 'en')).toEqual(['Last: 1 of 2 requirements written. Still missing: Requirement 2.', '3 pages are finished'])
  })

  test('the page of the running answer that is this document, and none of one that ended', () => {
    const here = page(9, 14, { documentId: DOC, proposalId: null })
    expect(pageWrittenHere([answer({ work: work({ pages: [page(1, 2), here] }) })], DOC)).toBe(here)
    expect(pageWrittenHere([answer({ work: work({ pages: [page(1, 2)] }) })], DOC)).toBeNull()
    expect(pageWrittenHere([ended('done', { pages: [here] })], DOC)).toBeNull()
    expect(pageWrittenHere([answer()], DOC)).toBeNull()
  })
})

describe('the card while it writes', () => {
  const running = answer({ stepCount: 3, todo: { lines: [{ id: 't1', words: 'Read the handbook and 14 files', state: 'done' }, { id: 't2', words: 'Write them', state: 'doing' }, { id: 't3', words: 'Go through the 13 cases', state: 'open' }], more: 0 }, work: work() })

  test('minutes, cost, Stop, the list with the count, and that the person can leave', () => {
    const html = chat(running)
    expect(html).toContain('data-answer-work="1"')
    expect(words(html)).toContain('Cost so far: $0.42, of $10.00 at most')
    expect(html).toContain('data-work-stop')
    expect(words(html)).toContain('Now: Write them , 9 of 14')
    expect(html.match(/data-todo-line="/g)).toHaveLength(3)
    expect(words(html)).toContain('You can close this page. What is written stays, and you get a message when it is done.')
    expect(html).not.toContain('data-work-page=')
  })

  test('one Stop: at the question box there is one only when the text of the answer may have pushed the card away', () => {
    expect(chat(running)).not.toContain('data-chat-cancel')
    const long = chat({ ...running, text: 'Nine of the fourteen are written.' })
    expect(long).toContain('data-chat-cancel')
    // one word for one thing
    expect(words(long)).not.toContain('Cancel')
    // while it only waits for the code there is no card yet, so the box has the one Stop
    const waits = chat(answer({ work: work({ pages: [] }), codeRead: { main: 1, onDemand: 0, opened: [], wait: { state: 'getting', at: at(1) } } }))
    expect(waits).not.toContain('data-answer-work')
    expect(waits).toContain('data-chat-cancel')
  })

  test('without a list: the page has its line; nothing yet: only the time', () => {
    const html = chat(answer({ work: work() }))
    expect(words(html)).toContain('Failed payment retry : 9 of 14 requirements')
    expect(html).not.toContain('Working on the answer…</span>')
    const begun = chat(answer({ work: work({ pages: [] }) }))
    expect(begun).toContain('data-answer-work')
    expect(begun).not.toContain('data-work-page=')
  })

  test('a guest is told no cost', () => {
    const html = chat(answer({ work: work({ costUsd: null, maxCostUsd: null }) }))
    expect(html).not.toContain('data-work-cost')
    expect(words(html)).not.toContain('$')
  })

  test('it waits for the model: when it tries again', () => {
    expect(words(chat(answer({ work: work({ waitsUntil: at(90) }) })))).toContain('The AI model or the workspace does not answer. The agent tries again at')
  })

  test('an answer without longer work is as it was', () => {
    const html = chat(answer({ todo: todo(['doing', 'open']), stepCount: 1 }))
    expect(html).not.toContain('data-answer-work')
    expect(words(html)).toContain('To do 0 of 2 done')
    expect(words(html)).toContain('Cancel')
    expect(workNow(answer())).toBeNull()
  })
})

describe('when it ended before all was there', () => {
  test('stopped: what is written, what is missing, and one button', () => {
    const html = chat(ended('stopped', {}, { proposals: [card] }))
    expect(html).toContain('data-work-end="stopped"')
    expect(words(html)).toContain('You stopped the agent. What is written stays.')
    expect(words(html)).toContain('9 of 14 requirements written. Still missing: Requirement 10,')
    expect(html.match(/data-work-go-on=/g)).toHaveLength(1)
    // not a second time in other words
    expect(words(html)).not.toContain('The answer was canceled.')
    expect(html).not.toContain('data-answer-go-on')
    expect(html).not.toContain('data-answer-ask-again')
  })

  test('each reason has its sentence, and none is said with the code of a failure', () => {
    for (const why of AGENT_WORK_ENDS) {
      const message = ended(why, {}, { status: why === 'stopped' ? 'canceled' : 'failed', errorCode: why === 'stopped' ? null : 'timeout', proposals: [card] })
      const html = chat(message)
      expect(endedEarly(message)).toBe(why === 'done' ? null : why)
      expect(html.includes('data-work-end')).toBe(why !== 'done')
      if (why !== 'done') expect(html).not.toContain('data-answer-problem')
      expect(words(html)).not.toContain('specs.agent.chat.work')
    }
  })

  test('money: how much is needed, and who can allow it', () => {
    const cost = ended('cost', { needsUsd: 4.2 }, { proposals: [card] })
    const editor = words(chat(cost))
    expect(editor).toContain('One request may cost $10.00 at most, and that is used up.')
    expect(editor).toContain('About $4.20 more is needed to finish. An owner or an admin of the organisation can allow more, under Settings, AI.')
    expect(editor).toContain('Go on begins a new request for the rest.')
    expect(chat(cost)).not.toContain('data-work-settings')
    expect(chat(cost, { isAdmin: true })).toContain('href="/o/acme/settings/ai"')
    expect(words(chat(cost, { isAdmin: true }))).toContain('You can allow more. Open AI settings')
    expect(words(chat(ended('day', { needsUsd: null }), { isAdmin: true }))).toContain('The agents of Acme used up what they may cost today.')
    expect(words(chat(ended('day', { needsUsd: null })))).not.toContain('is needed to finish')
    expect(words(chat(ended('cost', { costUsd: null, maxCostUsd: null })))).toContain('What one request may cost at most is used up.')
  })

  test('nothing came of it: says so, with the reason and the button that helps', () => {
    const none = ended('stuck', { pages: [] }, { text: '' })
    expect(isNothingWritten(none)).toBe(true)
    const html = chat(none)
    expect(html).toContain('data-work-nothing')
    expect(words(html)).toContain('Nothing was written. The agent tried two more times, and nothing new came of it.')
    expect(words(html)).not.toContain('What is written stays.')
    expect(html).toContain('data-work-go-on="tell"')
    expect(html).not.toContain('data-answer-empty')
    expect(isNothingWritten(ended('stuck', { pages: [page(1, 2)] }))).toBe(false)
    expect(isNothingWritten(ended('stuck', { pages: [] }, { changes: [{ documentId: DOC, suggestions: 2 }] as never }))).toBe(false)
  })

  test('who may not write any more has no button; nor has an answer that is not the last', () => {
    expect(chat(ended('rights'))).not.toContain('data-work-go-on')
    const later = chat(ended('time'), { after: [answer({ id: `${ANSWER.slice(0, -1)}9`, status: 'done', text: 'More.' })] })
    expect(later).toContain('data-work-end="time"')
    expect(later).not.toContain('data-work-go-on')
  })
})

describe('what is read out', () => {
  test('while it writes the state, and not each sentence; at the end why', () => {
    const running = answer({ text: 'First sentence. Second sentence.', work: work() })
    expect(liveWords([running], t)).toBe('')
    expect(minuteWords(running, running.work!, START + 11 * 60_000, t, 'en')).toBe('Writes for 11 minutes. Failed payment retry: 9 of 14 requirements.')
    expect(minuteWords(answer({ todo: { lines: [{ id: 't1', words: 'Read the handbook', state: 'doing' }], more: 0 }, work: work({ pages: [] }) }), work({ pages: [] }), START + 60_000, t, 'en')).toBe('Works for 1 minute. Read the handbook.')
    expect(liveWords([ended('time')], t)).toBe('The longest time that one request may take is over.')
    expect(liveWords([ended('stopped', { pages: [] })], t)).toBe('Nothing was written. You stopped the agent.')
    expect(liveWords([ended('done')], t)).toBe(t('specs.agent.chat.answered'))
  })
})
