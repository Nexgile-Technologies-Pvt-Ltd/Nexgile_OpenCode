import { describe, expect, test } from 'bun:test'
import {
  DICTATION_HINTS_MAX, DICTATION_LANGUAGES, DICTATION_MODELS, DICTATION_MODEL_FILES, DICTATION_NAMES_MAX, dictationDevice, dictationLanguage, dictationModelBytes,
  dictationModelFiles, dictationNames, hintNames, joinSpoken, languageName, mayDictateAt, proposedDictationModel,
} from '../index.ts'

const NAMES = ['total.ts', 'cart.ts', 'invoice.py', 'checkout.tsx', 'config.json', 'package.json', 'login.vue', 'orders.sql', 'server.go', 'applyVoucher', 'OrderList', 'user_store', 'README.md', 'index.ts', 'parseHttpRequest']
const write = (text: string, language?: string) => dictationNames(NAMES).write(text, language)

describe('names written right', () => {
  test.each([
    // As the small models of the browser wrote the recordings of the evaluation
    ['de', 'Bitte ändere in total Punkt TS die Rundung.', 'Bitte ändere in total.ts die Rundung.'],
    ['de', 'Sieh dir ordres Punkt SQL an.', 'Sieh dir orders.sql an.'],
    ['de', 'Sieh dir Orders.sql an.', 'Sieh dir orders.sql an.'],
    ['es', 'Cambia el color en check-out.tsx y ejecuta las pruebas.', 'Cambia el color en checkout.tsx y ejecuta las pruebas.'],
    ['es', 'Mira el archivo config punto yeison y dime.', 'Mira el archivo config.json y dime.'],
    ['fr', 'Ouvre invoice point P Y et explique.', 'Ouvre invoice.py et explique.'],
    ['ja', 'wogin.viewの間違いを直して', 'login.vueの間違いを直して'],
    ['ja', 'パッケージ.jsonを開いて', 'package.jsonを開いて'],
    ['ja', 'ログインドットビューの間違い', 'login.vueの間違い'],
    ['hi', 'मुझे बताओ कि सर्वर डॉट गो में गलती कहाँ है', 'मुझे बताओ कि server.go में गलती कहाँ है'],
    ['en', 'Open read me dot markdown please.', 'Open README.md please.'],
    ['en', 'Look at total dot t s, then stop.', 'Look at total.ts, then stop.'],
    ['de', 'Bitte ändere in total Punkt.ts, die Rundung.', 'Bitte ändere in total.ts, die Rundung.'],
    ['ja', 'パッケージロット.jsonを開いて', 'package.jsonを開いて'],
    ['es', 'Mira el archivo con fake.json y dime.', 'Mira el archivo config.json y dime.'],
    ['fr', 'Ouvre invoice.p.y, explique-moi.', 'Ouvre invoice.py, explique-moi.'],
    // Names without an ending
    ['de', 'Die Funktion apply Voucher rundet falsch.', 'Die Funktion applyVoucher rundet falsch.'],
    ['en', 'The function apply voucher is wrong.', 'The function applyVoucher is wrong.'],
    ['en', 'Look at user underscore store now.', 'Look at user_store now.'],
    ['en', 'Then parse HTTP request fails.', 'Then parseHttpRequest fails.'],
  ])('%s: %s', (language, heard, written) => {
    expect(write(heard, language)).toBe(written)
  })

  test.each([
    ['en', 'Show me the order list of this week.'],
    ['en', 'The total. Then the cart.'],
    ['de', 'Das ist der Punkt. Total falsch.'],
    ['de', 'Der Punkt ist: Die Summe stimmt nicht.'],
    ['fr', 'Le point total est faux.'],
    ['en', 'Look at server.js please.'],
    ['en', 'It costs 3.50 euros at example.com.'],
    ['ja', 'お客様の一覧が開くまで時間がかかります。'],
    ['ja', 'このロットを確認してください。'],
    // Files that are yet to be made, though they sound like one that is there
    ['en', 'Write a new readers.sql please.'],
    ['en', 'Write a readers.sql please.'],
    ['en', 'Put the users.sql beside it.'],
    ['es', 'Escribe un corto.ts nuevo.'],
    ['en', ''],
  ])('%s, left as it is: %s', (language, text) => {
    expect(write(text, language)).toBe(text)
  })

  test('two files in one sentence, and a name that is right already', () => {
    expect(write('Vergleiche total Punkt TS mit cart.ts und index Punkt TS.', 'de')).toBe('Vergleiche total.ts mit cart.ts und index.ts.')
  })

  test('without names nothing changes', () => {
    expect(dictationNames([]).write('total Punkt TS', 'de')).toBe('total Punkt TS')
  })

  test('a very large repository and a very long text are quick', () => {
    const many = Array.from({ length: 50_000 }, (_, i) => `module${i}Part.ts`)
    const names = dictationNames(['total.ts', ...many])
    const text = 'Bitte ändere in total Punkt TS die Rundung und starte danach die Tests noch einmal. '.repeat(100)
    const started = performance.now()
    expect(names.write(text, 'de').match(/total\.ts/g)).toHaveLength(100)
    expect(performance.now() - started).toBeLessThan(4_000)
    expect(DICTATION_NAMES_MAX).toBeLessThan(many.length)
  })

  test('hints are few, on one line each and without signs that a service refuses', () => {
    expect(hintNames(['total.ts', 'a<b>', 'line\nbreak', 'x'.repeat(81), 7, 'total.ts', 'cart.ts'])).toEqual(['total.ts', 'cart.ts'])
    expect(hintNames(Array.from({ length: 200 }, (_, i) => `f${i}.ts`))).toHaveLength(DICTATION_HINTS_MAX)
    expect(hintNames(undefined)).toEqual([])
  })
})

describe('languages', () => {
  test('codes, regions and the names that services answer', () => {
    expect(['de', 'de-AT', 'german', ' Japanese ', 'pt_BR', 'nb', 'zh-Hant', 'klingon', '', null].map(dictationLanguage)).toEqual(['de', 'de', 'de', 'ja', 'pt', 'no', 'zh', null, null, null])
  })
  test('each is named as its speakers write it', () => {
    expect(['de', 'fr', 'es', 'hi', 'ja'].map(code => languageName(code as 'de'))).toEqual(['Deutsch', 'Français', 'Español', 'हिन्दी', '日本語'])
    expect(new Set(DICTATION_LANGUAGES.map(languageName)).size).toBe(DICTATION_LANGUAGES.length)
  })
})

describe('pieces joined', () => {
  test.each([
    ['', ' Hallo.', 'Hallo.'],
    ['Hallo.', 'Wie geht es?', 'Hallo. Wie geht es?'],
    ['Hallo. ', 'Wie geht es?', 'Hallo. Wie geht es?'],
    ['Hallo.\n', 'Neu', 'Hallo.\nNeu'],
    ['直してください。', '次は', '直してください。次は'],
    ['開いて', 'package.json', '開いて package.json'],
    ['यह ठीक करो।', 'फिर', 'यह ठीक करो। फिर'],
    ['Hallo.', '  ', 'Hallo.'],
  ])('%j + %j', (before, next, joined) => {
    expect(joinSpoken(before, next)).toBe(joined)
  })
})

describe('models', () => {
  test('every file has a size and a sum, and is named once', () => {
    for (const id of DICTATION_MODELS) {
      const { revision, weights } = DICTATION_MODEL_FILES[id]
      expect(revision).toMatch(/^[0-9a-f]{40}$/)
      for (const device of Object.keys(weights) as ('cpu' | 'gpu')[]) {
        const files = dictationModelFiles(id, device)
        expect(new Set(files.map(file => file.path)).size).toBe(7)
        for (const file of files) expect([file.path, /^[0-9a-f]{64}$/.test(file.sha256), file.bytes > 0]).toEqual([file.path, true, true])
      }
    }
  })
  test('the size that is shown is the size that is fetched', () => {
    expect([dictationModelBytes('small', 'cpu'), dictationModelBytes('middle', 'cpu'), dictationModelBytes('middle', 'gpu'), dictationModelBytes('large', 'gpu')].map(bytes => Math.round(bytes / 1e6))).toEqual([80, 252, 413, 566])
  })
  test('the large one needs a graphics card, the small one never uses it', () => {
    expect([dictationDevice('large', false), dictationDevice('large', true), dictationDevice('middle', false), dictationDevice('middle', true), dictationDevice('small', true)]).toEqual([null, 'gpu', 'cpu', 'gpu', 'cpu'])
  })
  test('the proposal goes by the language and the computer', () => {
    expect([proposedDictationModel('de', false), proposedDictationModel('hi', false), proposedDictationModel('auto', true)]).toEqual(['small', 'middle', 'middle'])
  })
})

test('where names stand in a text: only what is written exactly as in the project', () => {
  const names = dictationNames(['total.ts', 'applyVoucher', '@acme/ui', 'src'])
  const marked = (text: string) => names.marks(text).map(({ at, end }) => text.slice(at, end))
  expect(marked('Ändere applyVoucher in total.ts. Dann applyvoucher, total und @acme/ui!')).toEqual(['applyVoucher', 'total.ts', '@acme/ui'])
  expect(marked('')).toEqual([])
  expect(dictationNames([]).marks('total.ts')).toEqual([])
})

test('where the organisation lets it be turned into words', () => {
  expect([mayDictateAt({ kind: 'any' }, 'a'), mayDictateAt({ kind: 'connection', connection: 'a' }, 'a'), mayDictateAt({ kind: 'connection', connection: 'a' }, 'b'), mayDictateAt({ kind: 'browser' }, 'a')]).toEqual([true, true, false, false])
})
