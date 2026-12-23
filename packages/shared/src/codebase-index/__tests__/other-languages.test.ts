/** LNG-4: code whose names and comments are not in English. The shops are `shops.ts`'s. */
import { afterEach, describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex } from '../codebase-index.ts'
import { queryTerms, splitIdentifier, tokenize, wordsOf } from '../tokenize.ts'
import { CUSTOMER_NUMBER, FIXTURES, SHOP_RULES } from './shops.ts'

const open: { index: CodebaseIndex; root: string }[] = []

afterEach(() => {
  for (const { index, root } of open.splice(0)) {
    index.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

async function indexOf(fill: (root: string) => void): Promise<CodebaseIndex> {
  const root = mkdtempSync(join(tmpdir(), 'other-languages-'))
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null })
  open.push({ index, root })
  fill(root)
  await index.ensureReady()
  return index
}

const shop = (name: string) => indexOf(root => cpSync(join(FIXTURES, name), root, { recursive: true }))
const files = (of: Record<string, string>) =>
  indexOf(root => {
    for (const [path, text] of Object.entries(of)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
  })

/** How many of the rules are in the first passage that a question finds, and in the first three. */
async function found(index: CodebaseIndex, language: 'en' | 'de' | 'ja', german = false): Promise<{ first: number; three: number }> {
  let first = 0
  let three = 0
  for (const rule of SHOP_RULES) {
    const { hits } = await index.search(rule[language], { maxHits: 5, maxHitsPerFile: 2 })
    const at = hits.findIndex(h => h.path === (german ? rule.german : rule.file) && h.startLine <= rule.line && h.endLine >= rule.line)
    if (at === 0) first++
    if (at >= 0 && at < 3) three++
  }
  return { first, three }
}

describe('the words of other scripts', () => {
  it('takes a run of Japanese, Chinese or Korean as its pairs of characters', () => {
    expect(tokenize('注文合計を計算')).toEqual(['注文', '文合', '合計', '計を', 'を計', '計算'])
    expect(tokenize('データ')).toEqual(['デー', 'ータ'])
    expect(tokenize('人々')).toEqual(['人々'])
    expect(tokenize('이름을 고객번호')).toEqual(['이름', '름을', '고객', '객번', '번호'])
    // characters of two units, and one that stands alone
    expect(tokenize('𠮷野家 税')).toEqual(['𠮷野', '野家', '税'])
  })

  it('leaves out pairs of hiragana, which are endings and particles', () => {
    expect(tokenize('保存しました')).toEqual(['保存', '存し'])
    expect(tokenize('から です')).toEqual([])
  })

  it('takes the Latin and the other letters of one name apart', () => {
    expect(tokenize('berechne注文合計')).toEqual(['berechne', '注文', '文合', '合計'])
    expect(tokenize('合計Total_v2')).toEqual(['合計', 'total_v2', 'total', 'v2'])
  })

  it('reads half-width kana, full-width letters and a letter with its mark apart as their usual form', () => {
    expect(tokenize('ｶﾅ')).toEqual(tokenize('カナ'))
    expect(tokenize('ＫＵＮＤＥ')).toEqual(['kunde'])
    expect(tokenize('Übertrag'.normalize('NFD'))).toEqual(tokenize('Übertrag'))
  })

  it('has no limit on a sentence without a space, and still one on a word of Latin letters', () => {
    expect(wordsOf('注文合計'.repeat(50)).length).toBe(199)
    expect(tokenize('a'.repeat(65))).toEqual([])
    expect(tokenize('Ü'.repeat(65))).toEqual([])
  })

  it('writes marked letters as code does', () => {
    expect(tokenize('Kündigung KUENDIGUNG')).toEqual(['kuendigung', 'kuendigung'])
    expect(tokenize('Straße STRASSE')).toEqual(['strasse', 'strasse'])
    expect(tokenize('numéro NUMERO')).toEqual(['numero', 'numero'])
    // no other script loses its marks
    expect(tokenize('йога ёлка')).toEqual(['йога', 'ёлка'])
    expect(tokenize('Ελλάδα')).toEqual(['ελλάδα'])
  })

  it('splits a name at a capital with a mark', () => {
    expect(splitIdentifier('berechneÜbertrag')).toEqual(['berechne', 'Übertrag'])
    expect(splitIdentifier('größeÄndern')).toEqual(['größe', 'Ändern'])
    expect(splitIdentifier('XMLÜbertrag')).toEqual(['XML', 'Übertrag'])
    expect(splitIdentifier('получитьЗаказ')).toEqual(['получить', 'Заказ'])
    // as before
    expect(splitIdentifier('parseHTTPResponse_v2')).toEqual(['parse', 'HTTP', 'Response', 'v2'])
  })

  it('counts the words of a question in another script', () => {
    expect(queryTerms('合計 合計')).toEqual(['合計'])
    expect(queryTerms('です')).toEqual([])
  })
})

describe('the same shop in three languages', () => {
  it('finds each rule of the English shop in the first three passages', async () => {
    expect(await found(await shop('shop-demo'), 'en')).toEqual({ first: 8, three: 13 })
  })

  it('finds each rule of the shop with German names, asked in German', async () => {
    expect(await found(await shop('laden-demo'), 'de', true)).toEqual({ first: 8, three: 13 })
  })

  it('finds the rules by Japanese comments, asked in Japanese and in English', async () => {
    const index = await shop('shop-ja-demo')
    // it was 1 and 1 while a whole sentence was one word
    expect(await found(index, 'ja')).toEqual({ first: 10, three: 12 })
    expect(await found(index, 'en')).toEqual({ first: 8, three: 12 })
  })

  it('does not know that KUNDNR is the customer number: the terms of the project say it', async () => {
    const index = await shop('laden-demo')
    const { file, line, name, en } = CUSTOMER_NUMBER
    expect((await index.search(en)).hits).toEqual([])
    const { hits } = await index.search(`${en} ${name}`)
    expect(hits.some(h => h.path === file && h.startLine <= line && h.endLine >= line)).toBe(true)
  })
})

describe('the index of such code', () => {
  it('finds a German word in a name without its marks, and the other way round', async () => {
    const index = await files({
      'src/vertrag.ts': 'export function pruefeKuendigung(vertrag: Vertrag) {\n  return vertrag.offen\n}\n',
      'src/größe.ts': '// die Größe der Fläche\nexport const flaeche = 1\n',
    })
    expect((await index.search('Prüfe Kündigung')).hits.map(h => h.path)).toEqual(['src/vertrag.ts'])
    expect((await index.search('groesse')).hits.map(h => h.path)).toEqual(['src/größe.ts'])
  })

  it('shows the line of a passage that has the Japanese word', async () => {
    const index = await files({ 'src/a.ts': `${'const x = 1\n'.repeat(12)}// 送料は無料\nconst y = 2\n` })
    const { hits } = await index.search('送料', { excerpt: 3 })
    expect(hits[0]).toMatchObject({ path: 'src/a.ts', line: 13 })
  })

  it('keeps the words of a Japanese comment in its copy on the disk', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'other-languages-cache-'))
    const root = mkdtempSync(join(tmpdir(), 'other-languages-'))
    try {
      writeFileSync(join(root, 'a.ts'), '// 送料は無料\nconst x = 1\n')
      const index = new CodebaseIndex(root, { watch: false, cacheDir })
      await index.ensureReady()
      await index.save()
      index.dispose()
      const again = new CodebaseIndex(root, { watch: false, cacheDir })
      await again.ensureReady()
      expect(again.filesRead).toBe(0)
      expect((await again.search('無料')).hits.map(h => h.path)).toEqual(['a.ts'])
      again.dispose()
    } finally {
      rmSync(cacheDir, { recursive: true, force: true })
      rmSync(root, { recursive: true, force: true })
    }
  })
})
