/**
 * The names of a repository in dictated text, written as they are (EVR-3): "total Punkt TS" is `total.ts`, "apply voucher"
 * is `applyVoucher`. Models that listen get some names along as a hint; this repairs what they still write as they heard it.
 *
 * A name is only put in where what was heard cannot well be anything else: a file with its ending, letters that spell the
 * name, or the words of the name in their order. An ordinary word stays one.
 */

/** Names of one repository that are looked for, at most. */
export const DICTATION_NAMES_MAX = 5_000
/** Of those, how many a model that listens is told beforehand: a hint of more words makes it worse, not better. */
export const DICTATION_HINTS_MAX = 40
export const DICTATION_NAME_MAX_LENGTH = 80

/** How one says the dot of a file, and the other signs, in the languages of the list. */
const DOT = new Set([
  '.', 'dot', 'point', 'punkt', 'punto', 'ponto', 'punt', 'punktum', 'kropka', 'tečka', 'pont', 'piste', 'punct', 'titik', 'nokta', 'chấm', 'точка', 'крапка',
  'डॉट', 'डोट', 'बिंदु', 'ドット', 'どっと', '点', '점', '닷', 'نقطة', 'נקודה', 'จุด', 'τελεία',
])
const OTHER_SIGNS = new Set([
  'underscore', 'unterstrich', 'dash', 'hyphen', 'bindestrich', 'minus', 'tiret', 'guion', 'guión', 'trattino', 'hífen', 'slash', 'schrägstrich', 'barra',
  'アンダースコア', 'ハイフン', 'スラッシュ',
])
/** Endings that are said as a word, or heard as another one. */
const ENDINGS: Record<string, readonly string[]> = {
  json: ['jason', 'jayson', 'jasón', 'yeison', 'yason', 'jsson', 'ジェイソン', 'ジェーソン', 'ジェイソ', 'जेसन', 'जैसन'],
  sql: ['sequel', 'essquel'],
  py: ['pie', 'pai', 'pi', 'python', 'पाई'],
  vue: ['view', 'viu', 'vju', 'vu', 'ビュー', 'व्यू'],
  go: ['गो', 'ゴー'],
  ts: ['tees', 'tace', 'typescript', 'टीएस', 'तीएस', 'ティーエス'],
  js: ['javascript', 'जेएस', 'ジェイエス', 'ジェーエス'],
  tsx: ['टीएसएक्स'],
  md: ['markdown'],
  yml: ['yaml'],
  yaml: ['yml'],
  rs: ['rust'],
  rb: ['ruby'],
  java: ['जावा', 'ジャバ'],
}
/** Words that say that a name of the code comes, or has just come. In front of English words in English text nothing else would. */
const CUES = new Set([
  'function', 'method', 'class', 'component', 'hook', 'variable', 'constant', 'type', 'interface', 'file', 'module', 'package', 'call', 'calls', 'calling', 'rename', 'import',
])

interface Word { text: string; at: number; end: number }

const strip = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '')
/** Runs of one script: Japanese has no spaces, so `login.vueの` is a name and then a word. */
const WORDS = /[\p{Script=Latin}\p{N}$]+|[ドロト]ット|(?:(?![ドロト]ット)[\p{Script=Katakana}ー])+|[\p{Script=Devanagari}]+|[\p{Script=Han}\p{Script=Hiragana}]|[^\P{L}\p{Script=Latin}\p{Script=Katakana}\p{Script=Devanagari}\p{Script=Han}\p{Script=Hiragana}]+|\./gu
/** What may stand between two parts of a name. */
const BETWEEN = /^[\s_\-/‐‑]*$/

function wordsOf(text: string): Word[] {
  return [...text.matchAll(WORDS)].map(match => ({ text: match[0], at: match.index, end: match.index + match[0].length }))
}

/** One mistake is a letter more, less or other, or two that changed places. */
function distance(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)]
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      let least = Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) least = Math.min(least, rows[i - 2]![j - 2]! + 1)
      row.push(least)
    }
    rows.push(row)
  }
  return rows[a.length]![b.length]!
}

const KANA_ROWS: Record<string, string> = {
  k: 'カキクケコ', s: 'サシスセソ', t: 'タチツテト', n: 'ナニヌネノン', h: 'ハヒフヘホ', m: 'マミムメモ', r: 'ラリルレロ',
  g: 'ガギグゲゴ', z: 'ザズゼゾ', j: 'ジヂ', d: 'ダヅデド', b: 'バビブベボヴ', p: 'パピプペポ',
}
const DEVANAGARI_ROWS: Record<string, string> = {
  k: 'कखक़ख़', g: 'गघग़', c: 'चछ', j: 'जझ', z: 'ज़', t: 'टठतथ', d: 'डढदधड़ढ़', n: 'णनङञंँ', p: 'पफ', f: 'फ़', b: 'बभव', m: 'म', r: 'रल', s: 'शषस',
}
const SOUND_OF = new Map(Object.entries(KANA_ROWS).concat(Object.entries(DEVANAGARI_ROWS)).flatMap(([sound, letters]) => [...letters.normalize('NFC')].map(letter => [letter, sound] as const)))

/** The consonants that one hears, which stay the same when `package` is written パッケージ or पैकेज. */
function sounds(text: string): string {
  const latin = text.toLowerCase().normalize('NFD').replace(/\p{Script=Inherited}/gu, '')
    .replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/g(?=[eiy])/g, 'j').replace(/x/g, 'ks').replace(/ch/g, 'c').replace(/[cq](?!h)/g, 'k')
  return [...(/\p{Script=Latin}/u.test(text) ? latin : text)]
    .map(letter => SOUND_OF.get(letter) ?? letter)
    .join('')
    .replace(/v/g, 'b').replace(/l/g, 'r').replace(/f/g, 'h').replace(/z/g, 's').replace(/j/g, 'g').replace(/h/g, '')
    .replace(/[^bcdgkmnprst]/g, '')
    .replace(/(.)\1+/g, '$1')
}

/** As a listener mixes them up who does not know the word: `config` and "con fake". */
const softened = (sounds: string): string => sounds.replace(/g/g, 'k').replace(/d/g, 't').replace(/b/g, 'p').replace(/(.)\1+/g, '$1')
/** With fewer consonants than this too many words sound alike. */
const ALIKE_FROM = 3
/** The word for the dot, heard as another one: パッケージロット.json */
const DOT_MISHEARD = /^[ロト]ット$/u

const splitEnding = (name: string): { stem: string; ending: string } | null => {
  const match = /^(.+)\.([\p{L}\p{N}]{1,8})$/u.exec(name)
  return match ? { stem: match[1]!, ending: match[2]!.toLowerCase() } : null
}

/** The parts of `applyVoucher` or `user_store`. */
const partsOf = (name: string): string[] => name.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean)

export interface DictationNames {
  write(text: string, language?: string | null): string
  /** Where names stand in a text, exactly as they are written in the project. */
  marks(text: string): { at: number; end: number }[]
}

/** The repair for the names of one repository, the likelier ones first. */
export function dictationNames(names: readonly string[]): DictationNames {
  /** Files by their ending. */
  const files = new Map<string, { name: string; key: string; sounds: string }[]>()
  /** Names that no ordinary word is written like, by their letters. */
  const others = new Map<string, { name: string; parts: number }>()
  for (const name of names.slice(0, DICTATION_NAMES_MAX)) {
    if (!name || name.length > DICTATION_NAME_MAX_LENGTH) continue
    const file = splitEnding(name)
    if (file) {
      const list = files.get(file.ending) ?? []
      if (!files.has(file.ending)) files.set(file.ending, list)
      list.push({ name, key: strip(file.stem), sounds: sounds(file.stem) })
      continue
    }
    const parts = partsOf(name)
    const key = strip(name)
    if (parts.length > 1 && key.length >= 5 && !others.has(key)) others.set(key, { name, parts: parts.length })
  }
  const longest = Math.max(0, ...[...others.values()].map(other => other.parts))

  /** The ending that begins at this word, spelt or said: `T S`, `TS`, `Jason`. */
  const endingAt = (words: Word[], from: number, text: string): { ending: string; last: number } | null => {
    let said = ''
    let found: { ending: string; last: number } | null = null
    for (let at = from; at < Math.min(words.length, from + 5); at++) {
      const word = words[at]!
      if (at > from && !BETWEEN.test(text.slice(words[at - 1]!.end, word.at))) break
      // After the first word only single letters belong to an ending
      if (at > from && [...word.text].length > 2) break
      // P.Y: letters that were said one by one
      if (word.text === '.' && at > from && /^\p{L}+$/u.test(said) && at - from === said.length * 2 - 1) continue
      const letters = strip(word.text)
      if (!letters) break
      said += letters
      if (files.has(said)) found = { ending: said, last: at }
      else for (const [ending, heard] of Object.entries(ENDINGS)) if (files.has(ending) && heard.includes(said)) found = { ending, last: at }
    }
    return found
  }

  /** The file whose name ends in front of the word at `dot`. */
  const fileBefore = (words: Word[], dot: number, ending: string, text: string): { name: string; first: number } | null => {
    let best: { name: string; first: number; cost: number } | null = null
    let said = ''
    for (let first = dot - 1; first >= Math.max(0, dot - 6); first--) {
      if (!BETWEEN.test(text.slice(words[first]!.end, words[first + 1]!.at))) break
      const word = strip(words[first]!.text)
      if (!OTHER_SIGNS.has(word)) said = word + said
      const heard = /\p{Script=Latin}/u.test(said) ? '' : sounds(said)
      for (const file of files.get(ending)!) {
        if (heard.length > 1 && heard === file.sounds) {
          best ??= { name: file.name, first, cost: 1 }
          continue
        }
        if (Math.abs(file.key.length - said.length) > 2) continue
        const wrong = file.key === said ? 0 : distance(file.key, said)
        const isNear = wrong === 0 || (file.key.length >= 4 && wrong <= Math.min(2, Math.floor(file.key.length / 3)))
        // The shortest stretch that fits: "in total.ts" is not `intotal.ts` with two mistakes
        if (isNear && (!best || wrong < best.cost)) best = { name: file.name, first, cost: wrong }
      }
      if (best?.cost === 0) break
    }
    if (best) return best
    // "total Punkt.ts": the dot as a word and as a sign
    if (dot > 1 && words[dot]!.text === '.' && (DOT.has(strip(words[dot - 1]!.text)) || DOT_MISHEARD.test(words[dot - 1]!.text))) return fileBefore(words, dot - 1, ending, text)
    return soundsLike(words, dot, ending, text)
  }

  /**
   * The file that several words sound like: "con fake.json" is `config.json`. One word is not enough, since it can be the name of a file that is yet to be
   * made, and neither is a stretch with a word that adds no sound, such as an article.
   */
  const soundsLike = (words: Word[], dot: number, ending: string, text: string): { name: string; first: number } | null => {
    let said = strip(words[dot - 1]!.text)
    if (!sounds(said)) return null
    for (let first = dot - 2; first >= Math.max(0, dot - 4); first--) {
      const word = strip(words[first]!.text)
      if (!BETWEEN.test(text.slice(words[first]!.end, words[first + 1]!.at)) || !sounds(word)) return null
      said = word + said
      const heard = softened(sounds(said))
      if (heard.length < ALIKE_FROM) continue
      const alike = files.get(ending)!.filter((file) => softened(file.sounds) === heard && Math.abs(file.key.length - said.length) <= 2)
      if (alike.length === 1) return { name: alike[0]!.name, first }
    }
    return null
  }

  const known = new Set([...files.values()].flatMap(list => list.map(({ name }) => name)).concat([...others.values()].map(({ name }) => name)))
  return {
    marks(text) {
      return [...text.matchAll(/[\p{L}\p{N}_$@][\p{L}\p{N}_$.@/-]*/gu)].flatMap(({ 0: word, index }) => {
        const name = word.replace(/[./@-]+$/, '')
        return known.has(name) ? [{ at: index, end: index + name.length }] : []
      })
    },
    write(text, language) {
      if (files.size === 0 && others.size === 0) return text
      const words = wordsOf(text)
      const changes: { at: number; end: number; name: string }[] = []
      const isTaken = (first: number) => changes.length > 0 && words[first]!.at < changes.at(-1)!.end
      for (let at = 0; at < words.length; at++) {
        const word = words[at]!
        if (at > 0 && at < words.length - 1 && DOT.has(word.text.toLowerCase()) && files.size > 0) {
          const ending = endingAt(words, at + 1, text)
          // A dot with a space after it ends a sentence
          const isSentence = word.text === '.' && /^\s/.test(text.slice(word.end, words[at + 1]!.at + 1))
          const file = ending && !isSentence && fileBefore(words, at, ending.ending, text)
          if (ending && file && !isTaken(file.first)) {
            while (changes.length > 0 && changes.at(-1)!.at >= words[file.first]!.at) changes.pop()
            changes.push({ at: words[file.first]!.at, end: words[ending.last]!.end, name: file.name })
            at = ending.last
            continue
          }
        }
        if (others.size === 0 || (changes.length > 0 && word.at < changes.at(-1)!.end)) continue
        let said = ''
        let found: { name: string; last: number } | null = null
        for (let last = at, count = 0; last < words.length && count <= longest + 1; last++, count++) {
          if (last > at && !BETWEEN.test(text.slice(words[last - 1]!.end, words[last]!.at))) break
          const part = strip(words[last]!.text)
          if (last === at && OTHER_SIGNS.has(part)) break
          if (!OTHER_SIGNS.has(part)) said += part
          const other = others.get(said)
          if (other && isMeant(words, at, last, other.parts, language)) found = { name: other.name, last }
        }
        if (found) {
          changes.push({ at: word.at, end: words[found.last]!.end, name: found.name })
          at = found.last
        }
      }
      let written = ''
      let from = 0
      for (const change of changes) {
        written += text.slice(from, change.at) + change.name
        from = change.end
      }
      return written + text.slice(from)
    },
  }

  /** Two English words in English text may just be two words: "the order list" names no `OrderList` unless somebody says so. */
  function isMeant(words: Word[], first: number, last: number, parts: number, language: string | null | undefined): boolean {
    if (first === last || parts > 2 || (language && language !== 'en')) return true
    if (words.slice(first, last + 1).some(word => OTHER_SIGNS.has(strip(word.text)))) return true
    const around = [words[first - 2], words[first - 1], words[last + 1]]
    return around.some(word => word !== undefined && CUES.has(strip(word.text)))
  }
}

/** What a model that listens is told beforehand: few names, each on one line and without the signs that a service refuses. */
export function hintNames(names: readonly unknown[] | undefined): string[] {
  const hints: string[] = []
  for (const name of names ?? []) {
    if (hints.length === DICTATION_HINTS_MAX) break
    if (typeof name === 'string' && name.length <= DICTATION_NAME_MAX_LENGTH && /^[^<>\p{Cc}]+$/u.test(name) && !hints.includes(name)) hints.push(name)
  }
  return hints
}
