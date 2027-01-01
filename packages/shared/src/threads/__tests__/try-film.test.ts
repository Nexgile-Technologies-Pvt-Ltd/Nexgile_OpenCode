/** What an agent did in a browser, in the words for people who cannot see the film (CWK-5). */
import { describe, expect, it } from 'bun:test'
import { captionForBrowserCommand } from '@nexgile/protocol'
import { COMPUTER_USE_DEEDS, PHONE_DEEDS } from '../../computer-use/types'
import { filmSteps, screenFilmSteps } from '../try-film'
import { TRY_DEEDS } from '../try-out'

const NAMES: Record<string, string> = { '@e1': 'Delete all', '@e2': 'Password', '@e3': 'He said “yes”' }
const step = (second: number, command: string, browser?: string) => {
  const parts = command.split(' ')
  return { second, command: parts[0]!, label: captionForBrowserCommand(parts, ref => NAMES[ref]), ...(browser ? { browser } : {}) }
}

describe('the text of a film', () => {
  it('says what a user does, with the names of what they use and never what they type', () => {
    expect(filmSteps([
      step(0, 'navigate http://localhost:5173/tasks?token=abc'), step(1, 'snapshot'), step(1, 'find Delete'), step(2, 'click @e1'), step(3, 'wait text Gone'),
      step(4, 'fill @e2 swordfish'), step(5, 'type swordfish'), step(6, 'key Enter Control'), step(7, 'select @e1 three'), step(8, 'scroll down 300'), step(9, 'screenshot'), step(10, 'back'),
    ])).toEqual([
      { second: 0, did: 'open', what: '/tasks' }, { second: 2, did: 'click', what: 'Delete all' }, { second: 4, did: 'fill', what: 'Password' }, { second: 5, did: 'fill' },
      { second: 6, did: 'press', what: 'Control+Enter' }, { second: 7, did: 'choose', what: 'Delete all' }, { second: 8, did: 'scroll' }, { second: 10, did: 'back' },
    ])
  })

  it('tells a phone from a wide window, however it was asked for', () => {
    expect(filmSteps([step(1, 'window-resize 390 844'), step(2, 'window-resize 1280 800'), step(3, 'device phone'), step(4, 'device desktop'), step(5, 'navigate http://shop.test --device phone'), step(6, 'device nonsense')]))
      .toEqual([{ second: 1, did: 'phone' }, { second: 2, did: 'wide' }, { second: 3, did: 'phone' }, { second: 4, did: 'wide' }, { second: 5, did: 'phone' }, { second: 5, did: 'open', what: '/' }])
  })

  it('says the same thing once when it was done again right away, and apart for two browsers', () => {
    expect(filmSteps([step(1, 'scroll down'), step(2, 'scroll down'), step(3, 'click @e1'), step(4, 'scroll down')]).map(({ second }) => second)).toEqual([1, 3, 4])
    expect(filmSteps([step(1, 'click @e1'), step(2, 'click @e1', 'gus'), step(3, 'click @e1')])).toEqual([{ second: 1, did: 'click', what: 'Delete all' }, { second: 2, did: 'click', what: 'Delete all', browser: 'gus' }, { second: 3, did: 'click', what: 'Delete all' }])
  })

  it('tells each press of a button or a key, for a thing pressed into the basket twice is there twice (QAL-1)', () => {
    expect(filmSteps([step(1, 'click @e1'), step(2, 'click @e1'), step(3, 'key Tab'), step(4, 'key Tab')]).map(({ second, did }) => [second, did])).toEqual([[1, 'click'], [2, 'click'], [3, 'press'], [4, 'press']])
  })

  it('keeps a name that holds quotes, says nothing of an element without a name, and ends after 200', () => {
    expect(filmSteps([step(1, 'click @e3'), step(2, 'click @e9')])).toEqual([{ second: 1, did: 'click', what: 'He said “yes”' }, { second: 2, did: 'click' }])
    expect(filmSteps(Array.from({ length: 900 }, (_, i) => step(i, i % 2 ? 'click @e1' : 'scroll up')))).toHaveLength(200)
  })

  it('has the same words for a program on the screen, whose window is named when it opens (MCH-7)', () => {
    expect(screenFilmSteps([{ did: 'open', app: 'Till', second: 0 }, { did: 'double_click', what: 'New sale', app: 'Till', second: 3 }, { did: 'type', app: 'Till' }]))
      .toEqual([{ second: 0, did: 'open', what: 'Till' }, { second: 3, did: 'click', what: 'New sale' }, { second: 0, did: 'fill' }])
    for (const { did } of screenFilmSteps([...COMPUTER_USE_DEEDS, ...PHONE_DEEDS].map(did => ({ did })))) expect(TRY_DEEDS).toContain(did)
  })
})
