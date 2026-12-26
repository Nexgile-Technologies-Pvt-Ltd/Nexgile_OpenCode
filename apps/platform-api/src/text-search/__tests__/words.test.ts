/** LNG-2: pairs of characters for scripts without spaces, and a question taken apart (`search_query` reads the parts). */
import { describe, expect, test } from 'bun:test'
import { anyRun, hasRuns, plainWords, readQuestion, runsOf, runTerms, runVector, usualForms } from '../words.ts'

const only = (typed: string) => {
  const { groups } = readQuestion(typed)
  expect(groups).toHaveLength(1)
  return groups[0]!
}

describe('the words of a text', () => {
  test('a run becomes overlapping pairs in order, and its last character', () => {
    expect(runVector('請求書を')).toBe("'請求':1 '求書':2 '書を':3 'を':4")
    expect(runVector('税')).toBe("'税':1")
  })

  test('punctuation, spaces, emoji and Latin letters end a run, and the next is no phrase with it', () => {
    expect(runsOf('請求書、送付。API設定😀完了 を')).toEqual(['請求書', '送付', '設定', '完了', 'を'])
    // 求 (2) and 付送 are not next to each other: position 3 is left out
    expect(runVector('請求。送付')).toBe("'請求':1 '求':2 '送付':4 '付':5")
  })

  test('half-width katakana is read as katakana, with its voicing marks', () => {
    expect(runsOf('ﾃﾞｰﾀ ﾊﾟｽﾜｰﾄﾞ')).toEqual(['データ', 'パスワード'])
    expect(runVector('ﾃﾞｰﾀ')).toBe(runVector('データ'))
  })

  test('a text without such a run has none', () => {
    for (const text of ['', 'invoice', 'Übergröße é ñ', '🙂', 'счёт']) {
      expect(runVector(text)).toBeNull()
      expect(hasRuns(text)).toBe(false)
      expect(plainWords(text)).toBeNull()
    }
    expect(hasRuns('ﾀ')).toBe(true)
  })

  test('the other words of the text stand alone, full-width letters as usual ones, and make no HTML tag', () => {
    expect(plainWords('APIの設定')!.trim()).toBe('API')
    expect(plainWords('番号ＲＥ－２０２４－１７です')!.trim()).toBe('RE-2024-17')
    expect(plainWords('＜b＞太字＜/b＞')).toBe('<\u001Fb> <\u001F/b>')
    expect(usualForms('Ａ１　！')).toBe('A1 !')
  })

  test('a word that looks the same but is written in other characters is that word, in a text and in a question', () => {
    const cases: Array<[string, string]> = [
      ['U\u0308bersicht', '\u00DCbersicht'], // from a Mac: "U" and two dots
      ['re\u00ADten\u00ADtion', 'retention'], // soft hyphens
      ['reten\u200Btion', 'retention'],
      ['con\uFB01rm o\uFB03ce', 'confirm office'],
      ['ERR\u20114711', 'ERR-4711'], // the hyphen that does not break
      ['\uFEFFfirst', 'first'],
    ]
    for (const [written, typed] of cases) {
      expect(plainWords(written)).toBe(typed)
      expect(plainWords(typed)).toBeNull()
      expect(readQuestion(written)).toEqual(readQuestion(typed))
    }
    // a Mac writes が as か with its mark, and a Korean syllable as its letters
    for (const word of ['ガイド', 'がある', '한국어']) expect(runVector(word.normalize('NFD'))).toBe(runVector(word))
    // the dash of a range and the joiner of a Persian word stay
    expect([usualForms('10–20'), usualForms('می\u200Cخواهم')]).toEqual(['10–20', 'می\u200Cخواهم'])
  })

  test('characters outside the basic plane are one character each', () => {
    expect(runVector('𠮷野家')).toBe("'𠮷野':1 '野家':2 '家':3")
  })

  test('a very long text keeps positions PostgreSQL takes, each once, and a bounded number', () => {
    const vector = runVector('請求書を十年間保存する'.repeat(6000))!
    const positions = [...vector.matchAll(/:([\d,]+)/g)].flatMap((m) => m[1]!.split(',').map(Number))
    expect(Math.max(...positions)).toBeLessThanOrEqual(16_383)
    for (const m of vector.matchAll(/:([\d,]+)/g)) {
      const list = m[1]!.split(',')
      expect(new Set(list).size).toBe(list.length)
      expect(list.length).toBeLessThanOrEqual(255)
    }
  })
})

describe('a question', () => {
  test('words, phrases, alternatives and excluded words', () => {
    expect(only('late invoice')).toEqual({ words: 'late invoice', not: [], runs: null, not_runs: [] })
    expect(only('"late invoice" -draft -"old one"')).toEqual({ words: '"late invoice"', not: ['draft', '"old one"'], runs: null, not_runs: [] })
    expect(readQuestion('invoice or receipt -draft').groups).toEqual([
      { words: 'invoice', not: [], runs: null, not_runs: [] },
      { words: 'receipt', not: ['draft'], runs: null, not_runs: [] },
    ])
    expect(only('"late or never"').words).toBe('"late or never"')
  })

  test('a run asks for its pairs one after the other; one character for whatever starts with it', () => {
    expect(only('請求書').runs).toBe("('請求' <-> '求書')")
    expect(only('請求').runs).toBe("'請求'")
    expect(only('税').runs).toBe("'税':*")
  })

  test('a typed sentence asks for its nouns, a quoted one for exactly that', () => {
    expect(runTerms('請求書の保存期間')).toEqual(['請求書', '保存期間'])
    expect(runTerms('データを送る')).toEqual(['データ', '送'])
    expect(runTerms('です')).toEqual(['です'])
    expect(runTerms('退款限额规定说明')).toEqual(['退款', '限额', '规定', '说明'])
    expect(runTerms('退款限额规定说')).toEqual(['退款', '限额', '规定', '定说'])
    expect(only('"請求書の保存"').runs).toBe("('請求' <-> '求書' <-> '書の' <-> 'の保' <-> '保存')")
  })

  test('words and runs together, excluded runs, half-width and full-width typing', () => {
    expect(only('API設定 -草稿')).toEqual({ words: 'API', not: [], runs: "'設定'", not_runs: ["'草稿'"] })
    expect(only('ﾃﾞｰﾀ').runs).toBe(only('データ').runs)
    expect(only('ＲＥ－１７').words).toBe('RE-17')
    expect(only('請求書　送付').runs).toBe("('請求' <-> '求書') & '送付'")
  })

  test('nothing to look for', () => {
    for (const typed of ['', '  ', '-', '""', '🙂', '!!! ???', 'or', '"']) expect([typed, readQuestion(typed).groups]).toEqual([typed, []])
  })

  test('hostile input stays inside its quotes', () => {
    const g = only("')|('a:* & !b \\ 請求' 書")
    expect(g.runs).toBe("'請求' & '書':*")
    expect(only('<DatePicker>').words).toBe('<\u001FDatePicker>')
  })

  test('a path is asked for word by word, and as one word, as texts stored before hold it', () => {
    expect(readQuestion('src/UserHandler.h -draft').groups).toEqual([
      { words: 'src/\u001FUserHandler.\u001Fh', not: ['draft'], runs: null, not_runs: [] },
      { words: 'src/UserHandler.h', not: ['draft'], runs: null, not_runs: [] },
    ])
    expect(readQuestion('src/UserHandler.h').marks.words).toEqual(['src', 'UserHandler', 'h'])
    for (const one of ['1.5', 'v2.10', 'REQ-1.2', 'and. so', '1/ 2']) expect([one, readQuestion(one).groups.length]).toEqual([one, 1])
  })

  test('marks: what was typed, without what is excluded', () => {
    expect(readQuestion('API設定 "late fee" -草稿 -old').marks).toEqual({ words: ['API', 'late', 'fee'], runs: ['設定'] })
  })
})

test("an agent's text needs any of its pairs, but not those of hiragana alone", () => {
  expect(anyRun('請求書です')).toBe("'請求' | '求書' | '書で'")
  expect(anyRun('Invoices are kept')).toBeNull()
  expect(anyRun('です')).toBeNull()
})
