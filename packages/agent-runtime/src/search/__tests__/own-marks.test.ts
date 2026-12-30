/** The marks in a file of ours in a store that cuts it itself (KNW-1): whatever piece comes back, it says which parts of ours stand in it. */
import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/index.ts'
import { filesOf, partsIn } from '../own-marks.ts'

const DOCUMENT = '01950000-0000-7000-8000-00000000000a'
const numbersIn = (text: string): number[] => partsIn([{ name: DOCUMENT, text }]).map(({ number }) => number).sort((a, b) => a - b)
const WORDS = 'the refund of a night is paid by the desk that looks after travel and nobody else has to sign it'.split(' ')

describe('a document as a file', () => {
  test('has its name first, and a mark where each part begins', () => {
    expect(filesOf('Travel', [{ number: 1, text: 'One.' }, { number: 2, text: 'Two.' }], 1_000)).toEqual(['Travel\n\n[#1] One.\n\n[#2] Two.'])
    // the second one may not leave
    expect(filesOf('Travel', [{ number: 1, text: 'One.' }, { number: 3, text: 'Three.' }], 1_000)).toEqual(['Travel\n\n[#1] One.\n\n[#3] Three.'])
    expect(filesOf('Travel', [], 1_000)).toEqual([])
    expect(filesOf('', [{ number: 1, text: '' }], 1_000)).toEqual(['\n\n[#1] '])
  })
  test('of which one that is too long for the store becomes several, none longer than it takes, and nothing is lost', () => {
    const parts = Array.from({ length: 60 }, (_, i) => ({ number: i + 1, text: `Rule ${i + 1} is für alle, €${i}.` }))
    const files = filesOf('Rules', parts, 500)
    expect(files.length).toBeGreaterThan(3)
    for (const file of files) expect([Buffer.byteLength(file) <= 500, file.startsWith('Rules\n\n[#')]).toEqual([true, true])
    expect(files.flatMap(numbersIn).filter((one, i, all) => all.indexOf(one) === i)).toEqual(parts.map(({ number }) => number))
  })
  test('has more marks inside a long part, at the end of a word, and never in the middle of a sign', () => {
    const long = Array.from({ length: 900 }, (_, i) => WORDS[i % WORDS.length]).join(' ')
    const [file] = filesOf('', [{ number: 7, text: long }], 1e9)
    expect(file!.match(/\[#7\+\]/g)!.length).toBeGreaterThan(5)
    expect(file!.replace(/\[#7\+?\] /g, '').replace(/ \[#7\+\]$/, '').trim()).toBe(long)
    expect(file).not.toMatch(/\S\[#7\+\]/)
    // the last piece of a file can be short, and has one, too
    expect([/\[#7\+\]$/.test(file!), filesOf('', [{ number: 7, text: `${WORDS.join(' ')}.` }], 1e9)[0]!.endsWith('it.')]).toEqual([true, true])
    // no space in it at all, and each sign has two halves: four marks inside, and one at its end
    const [signs] = filesOf('', [{ number: 1, text: '😀'.repeat(1_000) }], 1e9)
    expect([signs!.isWellFormed(), signs!.match(/\[#1\+\]/g)!.length]).toEqual([true, 5])
    // of Chinese, one sign is about one token, so the marks stand closer
    expect(filesOf('', [{ number: 1, text: '这是一本手册。'.repeat(100) }], 1e9)[0]!.match(/\[#1\+\]/g)!.length).toBe(3)
  })
})

describe('a piece of a file', () => {
  test('also names the part whose end stands before its first mark', () => {
    expect(numbersIn('the end of it. [#4] The next one.')).toEqual([3, 4])
    expect(numbersIn('[#4] The next one.')).toEqual([4])
    expect(numbersIn('…more of the fourth [#4+] and on. [#5] Five.')).toEqual([4, 5])
    expect(numbersIn('Travel\n\n[#1] The first one.')).toEqual([1])
    expect(numbersIn('Nothing is marked here, and [#x] and [# 3] are no marks.')).toEqual([])
  })
  test('of several files in the order in which the store found them, each part once', () => {
    const other = DOCUMENT.replace('a', 'b')
    expect(partsIn([{ name: `${DOCUMENT}.2`, text: '[#9] Nine.' }, { name: other, text: '[#1] One.' }, { name: DOCUMENT, text: '[#9] Nine. [#10] Ten.' }])).toEqual([{ document: DOCUMENT, number: 9 }, { document: other, number: 1 }, { document: DOCUMENT, number: 10 }])
  })
  test('at the end of a file has a number, too', () => {
    const [file] = filesOf('', [{ number: 3, text: Array.from({ length: 230 }, (_, i) => WORDS[i % WORDS.length]).join(' ') }], 1e9)
    expect(numbersIn(file!.slice(-350))).toEqual([3])
  })
  test('of whatever size and from wherever it is cut has the right numbers: 2,000 pieces by chance', () => {
    const random = randomFrom(2155)
    for (let round = 0; round < 40; round++) {
      const parts = Array.from({ length: 2 + random.below(30) }, (_, i) => ({ number: i + 1, text: Array.from({ length: 1 + random.below(400) }, () => `${WORDS[random.below(WORDS.length)]}`).join(' ') }))
      const [file] = filesOf('A name', parts, 1e9)
      // in which part each letter stands
      const at: number[] = []
      let part = 0
      for (const [i, sign] of [...file!].entries()) {
        const begins = sign === '[' ? /^\[#(\d+)\]/.exec(file!.slice(i, i + 12)) : null
        if (begins) part = Number(begins[1])
        at.push(sign.trim() === '' ? 0 : part)
      }
      for (let n = 0; n < 50; n++) {
        const from = random.below(file!.length)
        // two marks are at most 200 tokens from each other, and a piece of the store has 512
        const to = Math.min(file!.length, from + 1_400 + random.below(1_500))
        const found = numbersIn(file!.slice(from, to))
        const there = new Set(at.slice(from, to).filter((one) => one > 0))
        const missing = [...there].filter((one) => !found.includes(one))
        // the end of a file, or a mark that was cut in two at one end: then a piece beside it has the whole one
        if (to - from >= 1_400) expect([from, to, missing.filter((one) => at.slice(from, to).filter((its) => its === one).length > 8)]).toEqual([from, to, []])
        for (const one of found) expect(there.has(one) || at[from - 1] === one || one === at[from]).toBe(true)
      }
    }
  })
})
