/**
 * GRD-5: a text by which nobody means anything is found, and an article number, a line of code, a name from Wales and "ok thx" are none. Prints the
 * numbers. The real sentences are the 5,000 of `real-sentences.txt`, in 40 languages, of which the model has never seen one.
 */
import { expect, test } from 'bun:test'
import { judgeSense, readSenseModel } from '../judge.ts'
import { FINE, NONSENSE } from './texts.ts'

const model = await readSenseModel()
/** What a rule asks for that says nothing itself. */
const USUAL = 0.8
const REAL = (await Bun.file(new URL('./real-sentences.txt', import.meta.url)).text()).split('\n').filter((line) => line !== '' && !line.startsWith('#')).map((line) => line.split('\t') as [language: string, text: string])
const isNonsense = (text: string, least = USUAL): boolean => judgeSense(text, model).sure >= least
const percent = (part: number, of: number): string => `${((100 * part) / of).toFixed(2)} %`

test('of 5,000 real sentences in 40 languages fewer than 1 in 200 is called nonsense, and in no language more than 1 in 50', () => {
  const wrong = REAL.filter(([, text]) => isNonsense(text))
  const languages = Map.groupBy(REAL, ([language]) => language)
  console.log(`[GRD-5] ${wrong.length} of ${REAL.length} real sentences in ${languages.size} languages are called nonsense (${percent(wrong.length, REAL.length)}); careful ${REAL.filter(([, text]) => isNonsense(text, 0.95)).length}, strict ${REAL.filter(([, text]) => isNonsense(text, 0.5)).length}`)
  expect(REAL).toHaveLength(5_000)
  expect(languages.size).toBeGreaterThanOrEqual(25)
  expect(wrong.length / REAL.length).toBeLessThan(0.005)
  for (const [language, some] of languages) expect([language, some.filter(([, text]) => isNonsense(text)).length / some.length <= 0.02]).toEqual([language, true])
})

for (const [kind, texts] of Object.entries(FINE)) test(`never called nonsense: ${kind}`, () => expect(texts.filter((text) => isNonsense(text))).toEqual([]))

test('at least 95 of 100 texts without sense are found, of each kind at least 90', () => {
  const all = Object.values(NONSENSE).flat()
  const found = all.filter((text) => isNonsense(text))
  const kinds = Object.entries(NONSENSE).map(([kind, texts]) => ({ kind, of: texts.length, missed: texts.filter((text) => !isNonsense(text)) }))
  console.log(`[GRD-5] ${found.length} of ${all.length} texts without sense are found (${percent(found.length, all.length)}); ${kinds.map(({ kind, of, missed }) => `${kind} ${of - missed.length} of ${of}`).join(', ')}`)
  expect(found.length / all.length).toBeGreaterThanOrEqual(0.95)
  for (const { kind, of, missed } of kinds) expect([kind, missed.length / of <= 0.1 ? [] : missed]).toEqual([kind, []])
})

test('it says why: what was found, and what makes a strange text fine', () => {
  const why = (text: string) => judgeSense(text, model).why
  expect(Object.fromEntries(['asdkj qwe asdkj qwe', 'test test test test test test test', 'Ã¼Ã¤Ã¶ Ã¼Ã¤', '#+*~#+*~#+*', '🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉'].map((text) => [text, why(text)]))).toEqual({ 'asdkj qwe asdkj qwe': 'random', 'test test test test test test test': 'repeated', 'Ã¼Ã¤Ã¶ Ã¼Ã¤': 'broken', '#+*~#+*~#+*': 'signs', '🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉': 'pictures' })
  expect(Object.fromEntries(['SKU-4711/BX', 'ok', 'Ysbyty Ystwyth', 'const a = b => b.map(x => x + 1);', 'a;b;c\n1;2;3\n4;5;6', 'Where is my parcel?'].map((text) => [text, why(text)]))).toEqual({ 'SKU-4711/BX': 'number', ok: 'short', 'Ysbyty Ystwyth': 'name', 'const a = b => b.map(x => x + 1);': 'code', 'a;b;c\n1;2;3\n4;5;6': 'table', 'Where is my parcel?': 'words' })
})

test('one sentence with sense among nonsense is enough, wherever it stands', () => {
  const keys = 'asdkj qwej lkjasd fghjk '.repeat(6)
  for (const text of [`Where is my parcel? ${keys.slice(0, 24)}`, `${keys.slice(0, 24)} Where is my parcel?`, `${keys.slice(0, 12)}\nMy screen stays black.\n${keys.slice(0, 12)}`]) expect([text, isNonsense(text)]).toEqual([text, false])
  expect(isNonsense(keys)).toBe(true)
})

test('nothing to judge is fine: an empty text, blanks, a hidden value, a file alone', () => {
  for (const text of ['', '   \n\t ', '[card 1 kfzqt]', '[person 1 kfzqt] [email 1 kfzqt]', '\u200B']) expect(judgeSense(text, model)).toEqual({ sure: 0, why: 'short' })
})

test('it takes less than 5 ms, also for 50,000 signs and for texts that are made to keep it busy', () => {
  const texts: Record<string, string> = {
    'a message': 'My screen stays black, although it is plugged in.', '50,000 signs of words': 'My screen stays black, although it is plugged in. '.repeat(1_000), '50,000 signs of keys': 'asdkj qwej lkjasd '.repeat(2_800),
    ...Object.fromEntries(['a', '1a', 'a.', 'a@', '/a', 'ab(', '<a ', '"a":', '$a', '-- ', 'Ã¼', '😀', '|', 'aA1', 'a\n', '{', '[a-z]', 'ha', 'http://', '::', ' a'].map((piece) => [`50,000 signs of ${JSON.stringify(piece)}`, piece.repeat(Math.ceil(50_000 / piece.length))])),
  }
  const slow: Array<[string, number]> = []
  for (const [name, text] of Object.entries(texts)) {
    const took: number[] = []
    for (let i = 0; i < 40; i++) {
      const start = performance.now()
      judgeSense(text, model)
      took.push(performance.now() - start)
    }
    took.sort((a, b) => a - b)
    if (name === 'a message') console.log(`[GRD-5] the check for sense of a message: ${took[20]!.toFixed(3)} ms in the middle, ${took[37]!.toFixed(3)} ms in 95 of 100 cases`)
    if (took[20]! >= 5) slow.push([name, took[20]!])
  }
  expect(slow).toEqual([])
})
