import { expect, test } from 'bun:test'
import { checkIn, SAID_NO_CHECK, saidNoRefuses, saidNoWords } from '../index.ts'
import { saidNoIn } from '../said-no.ts'

const ALL = [saidNoWords('decide', [3]), saidNoWords('write', [3, 12]), saidNoWords('use', [1]), saidNoRefuses('write', [7]), saidNoRefuses('use', [7, 8])]

test('each sentence of the record is read in the language of the page, with its numbers', () => {
  for (const words of ALL) {
    expect(saidNoIn('en', words)).toBe(words)
    const german = saidNoIn('de', words)
    expect(german).not.toBe(words)
    expect(german.match(/\d+(?:, \d+)*/)![0]).toBe(words.match(/\d+(?:, \d+)*/)![0])
    expect(checkIn('de', SAID_NO_CHECK, words)).toEqual({ name: 'Jemand hat Nein gesagt', reason: german, isOurs: true })
  }
  expect(new Set(ALL.map((words) => saidNoIn('de', words))).size).toBe(ALL.length)
})

test('words of somebody else stay as they are, also when they look like ours', () => {
  for (const words of ['', 'No.', ALL[0]!.replace('3', 'three'), `${ALL[0]} And more.`, ALL[1]!.replace('3, 12', '3,, 12'), ALL[0]!.replace('no. 3', 'no. ')]) expect(saidNoIn('de', words)).toBe(words)
})
