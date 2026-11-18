import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core/types'
import { caretOnEdgeLine, NOT_BROWSING, sentPromptHistory, stepPromptHistory, type PromptHistoryState } from '../prompt-history'

let seq = 0
const msg = (role: Message['role'], content: string, extra: Partial<Message> = {}): Message =>
  ({ id: `m${++seq}`, role, content, timestamp: ++seq, ...extra })

describe('sentPromptHistory', () => {
  it('lists the person\'s sent messages newest first', () => {
    const messages = [
      msg('user', 'first'), msg('assistant', 'answer 1'),
      msg('user', 'second'), msg('assistant', 'answer 2'),
      msg('user', 'third'),
    ]
    expect(sentPromptHistory(messages)).toEqual(['third', 'second', 'first'])
  })

  it('leaves out hidden and app-sent messages, empty ones and a repeat in a row', () => {
    const messages = [
      msg('user', 'run the tests'),
      msg('user', 'run the tests'),
      msg('user', 'Continue the task in Code mode.', { hidden: true }),
      msg('user', 'from the coordinator', { sender: 'coordinator' } as Partial<Message>),
      msg('user', '   '),
      msg('user', 'commit it'),
    ]
    expect(sentPromptHistory(messages)).toEqual(['commit it', 'run the tests'])
  })

  it('keeps a message sent again later, not next to its copy', () => {
    expect(sentPromptHistory([msg('user', 'a'), msg('user', 'b'), msg('user', 'a')])).toEqual(['a', 'b', 'a'])
  })
})

describe('stepPromptHistory', () => {
  const history = ['third', 'second', 'first']

  it('walks ↑ from the newest to the oldest and stops there', () => {
    let state: PromptHistoryState = NOT_BROWSING
    const seen: string[] = []
    for (;;) {
      const step = stepPromptHistory(history, state, 'older', state.index === -1 ? '' : state.shown)
      if (!step) break
      state = step.state
      seen.push(step.text)
    }
    expect(seen).toEqual(['third', 'second', 'first'])
    expect(state.index).toBe(2)
  })

  it('walks ↓ back and gives back the draft past the newest', () => {
    let state: PromptHistoryState = NOT_BROWSING
    state = stepPromptHistory(history, state, 'older', 'half typed')!.state
    state = stepPromptHistory(history, state, 'older', 'third')!.state
    expect(state).toEqual({ index: 1, draft: 'half typed', shown: 'second' })

    const back1 = stepPromptHistory(history, state, 'newer', 'second')!
    expect(back1.text).toBe('third')
    const back2 = stepPromptHistory(history, back1.state, 'newer', 'third')!
    expect(back2).toEqual({ state: NOT_BROWSING, text: 'half typed' })
    // ↓ while not browsing does nothing (the caret moves as usual)
    expect(stepPromptHistory(history, back2.state, 'newer', 'half typed')).toBeNull()
  })

  it('does nothing in a chat with no sent message', () => {
    expect(stepPromptHistory([], NOT_BROWSING, 'older', '')).toBeNull()
  })
})

describe('caretOnEdgeLine', () => {
  it('counts an empty box as both its first and last line', () => {
    expect(caretOnEdgeLine('first', { text: '', caret: 0 })).toBe(true)
    expect(caretOnEdgeLine('last', { text: '', caret: 0 })).toBe(true)
  })

  it('uses line breaks: ↑ only from the first line, ↓ only from the last', () => {
    const text = 'line one\nline two'
    expect(caretOnEdgeLine('first', { text, caret: 4 })).toBe(true)
    expect(caretOnEdgeLine('first', { text, caret: 12 })).toBe(false)
    expect(caretOnEdgeLine('last', { text, caret: 12 })).toBe(true)
    expect(caretOnEdgeLine('last', { text, caret: 4 })).toBe(false)
  })

  it('uses the measured line when a long line wraps', () => {
    const text = 'one long line that wraps onto a second line in the box'
    // Box content from 0 to 40 px, lines 20 px high
    const onFirst = { text, caret: 5, caretTop: 0, caretBottom: 20, lineHeight: 20, contentTop: 0, contentBottom: 40 }
    const onSecond = { text, caret: 50, caretTop: 20, caretBottom: 40, lineHeight: 20, contentTop: 0, contentBottom: 40 }
    expect(caretOnEdgeLine('first', onFirst)).toBe(true)
    expect(caretOnEdgeLine('last', onFirst)).toBe(false)
    expect(caretOnEdgeLine('first', onSecond)).toBe(false)
    expect(caretOnEdgeLine('last', onSecond)).toBe(true)
  })
})
