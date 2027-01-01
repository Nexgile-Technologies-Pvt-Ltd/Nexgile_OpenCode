/**
 * Whether anybody meant something by a text (GRD-5): random letters, the same word again and again, letters broken by a wrong encoding, rows of
 * signs or of little pictures. It takes well under a millisecond for a message and asks nobody. It does not judge whether a text is clever, right or
 * polite, and it lets go what only a program or a colleague understands: numbers of articles, code, tables, names, short answers.
 */
import type { Senseless, Sensible } from '@nexgile/agent-spec/content-rules'
import { CONTENT_MEANINGS, type ContentKind } from '../../contracts/index.ts'
import { SIGN } from '../signs.ts'
import { WORDS } from './features.ts'
import { ENOUGH, readSenseWeights, SenseModel } from './model.ts'

/**
 * What the small models have hidden is put back before a text is judged. They take letters without sense for a town, a company or a name, and nothing is left
 * of `asdf qwer` then that could say anything. What the rules of shape have hidden, such as a key, keeps its sign: letters by chance are right there.
 */
export const KINDS_TO_JUDGE: readonly ContentKind[] = CONTENT_MEANINGS

export interface SenseVerdict {
  /** From 0 to 1: how sure it is that nobody meant anything by it. */
  sure: number
  why: Senseless | Sensible
}

export const SENSE_MODEL_FILE = new URL('./model.bin', import.meta.url)
/** The model of this program. It is read once, and stays in the memory: 110 KB. */
let here: Promise<SenseModel> | null = null
export const senseModel = (): Promise<SenseModel> =>
  (here ??= readSenseModel().catch((error: unknown) => {
    here = null
    throw error
  }))
export const readSenseModel = async (): Promise<SenseModel> => new SenseModel(readSenseWeights(await Bun.file(SENSE_MODEL_FILE).bytes()))

const fine = (why: Sensible): SenseVerdict => ({ sure: 0, why })
const round = (sure: number): number => Math.round(Math.min(sure, 0.99) * 100) / 100

// ── what a program understands ──────────────────────────────────────────────

/** A web address, an address for mail, the path of a file. */
const PLACES = /\bhttps?:\/\/\S+|(?<![\w.+-])[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+|(?:[A-Za-z]:|\.{0,2})?(?:[\\/][\w.@~-]+){2,}[\\/]?/gu
/** Letters and digits in one piece, such as `SKU-4711/BX`, `4711`, `A8F3-99C1`, `v2.10.3`. */
const PIECES = /[^\s,;:"“”„(){}[\]<>|]+/gu
const isNumber = (piece: string): boolean => {
  if (!/\d/.test(piece)) return false
  const letters = piece.replaceAll(/[^\p{L}]/gu, '')
  if (letters.length === 0) return !/^(\d)\1{11,}$/.test(piece.replaceAll(/\D/g, ''))
  if (/^[\da-f-]{6,64}$/i.test(piece)) return true
  // capitals and digits, or a few letters at one end: `kfz4711`, `12kg`. Fingers on the keys change between both more often
  if (letters === letters.toUpperCase() || letters.length <= 3) return piece.length <= 40
  return piece.length <= 40 && (piece.match(/\p{L}(?=\d)|\d(?=\p{L})/gu)?.length ?? 0) <= 1
}

/** `ISBN 978-3-…`: what kind of number it is, in capitals. */
const NAMED_NUMBER = /(?<![\p{L}\d])\p{Lu}{2,5}[ .:#]{1,3}(?=\S{0,3}\d)/gu
/** Four letters stand for the parts of a gene. */
const GENE = /^[ACGTUN\s]{8,}(?:\d|$)/

const CODE_WORDS = /\b(?:const|let|var|function|return|class|import|export|def|elif|lambda|public|private|static|void|int|string|boolean|null|undefined|SELECT|INSERT|UPDATE|DELETE|FROM|WHERE|JOIN|CREATE|TABLE|sudo|curl|npm|git|docker|echo|grep|chmod|println|printf|console|struct|fn|impl|async|await|foreach|endif|begin|end)\b/
const CODE_SIGNS = /=>|->|::|\(\)|&&|\|\||[=!<>]=|\+=|\/\/|\/\*|\*\/|<\/?[a-z][\w-]*(?:\s[^<>]{0,200})?\/?>|"\s*:|[;{]\s*$|^\s*[}\]]|\w\(\w*[^)]{0,80}\)|\$\{|\$\w+|--\w{2,}|\b\w+\.\w+\(|[=+*]\s*\d|\\[dwsnbt]|\[\^?[a-z0-9]-[a-z0-9]\]/gm
/** It is written for a program: two of its signs, or one beside one of its words. */
function isCode(text: string): boolean {
  const signs = text.match(CODE_SIGNS)?.length ?? 0
  return signs >= 2 || (signs >= 1 && CODE_WORDS.test(text)) || /^\s*[{[][\s\S]*["\d\]}][\s\S]*[}\]]\s*$/.test(text)
}

/** Two rows or more with the same signs between their cells. */
function isTable(text: string): boolean {
  const rows = text.split('\n').filter((row) => row.trim() !== '')
  if (rows.length < 2) return false
  for (const sign of ['|', '\t', ';', ',']) {
    const cells = rows.map((row) => row.split(sign).length)
    if (cells[0]! >= 3 && cells.filter((count) => count === cells[0]).length >= rows.length * 0.8) return true
  }
  return false
}

/** What a program packs into letters: Base64 has capitals, small letters and digits in one long piece, as nobody types it. */
function isData(text: string): boolean {
  const piece = text.replaceAll(/\s+/g, '').replace(/^data:[\w/+.-]+;base64,/, '')
  if (piece.length < 24 || !/^[\w+/.-]+={0,2}$/.test(piece) || (/\s/.test(text.trim()) && !text.trim().split(/\s+/).slice(0, -1).every((row) => row.length >= 60))) return false
  const share = (sign: RegExp) => (piece.match(sign)?.length ?? 0) / piece.length
  return share(/[A-Z]/g) > 0.12 && share(/[a-z]/g) > 0.12 && share(/\d/g) > 0.02
}

// ── what nobody understands ─────────────────────────────────────────────────

/** What Windows shows for the bytes 128 to 159 and 160 to 191. */
const BYTES = String.raw`[\u0080-\u00BF\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178]`
/** The bytes of UTF-8 that were read as letters of Latin 1: `Ã¼`, `â€™`, `Ð¿`, `ã‚`. And the sign for a letter that was lost. */
const BROKEN = new RegExp(String.raw`[\u00C2-\u00DF]${BYTES}|[\u00E0-\u00EF]${BYTES}{1,2}|\u00F0${BYTES}{2,3}|\uFFFD+`, 'g')
function brokenIn(text: string): number {
  const found = text.match(BROKEN)
  if (!found) return 0
  const signs = text.replaceAll(/\s+/g, '').length
  return found.reduce((sum, one) => sum + one.length, 0) / signs
}

const PICTURES = /\p{Extended_Pictographic}|\p{Regional_Indicator}/gu
/** So people laugh: `hahaha`, `jajaja`, `хахаха`, `ههههه`, `kkkkk`, `55555`. */
const LAUGHS = /^(?:(?:b?[wm]?(?:ha|he|hi|ja|je|хa|ха|хе|аха|χα|ㅋ|ㅎ|ه|哈|呵|笑|ค่า|xa|lo|ah|eh)){2,}[hlx]?|k{3,}|5{3,}|w{3,}|x+d+|j(?:aj)+a?)$/iu

/** In Czech and Slovak `r` and `l` carry a syllable, and what somebody did ends in `l`: `zmrzl`, `scvrkl`, `zhltl`. */
const WITHOUT_VOWELS = /^[bcčdhkmnpsštvzž]{0,4}[rl][bcčdhkmnpsštvzž]{1,3}l$/u

/** How often the same words come again in a stretch of forty, and at most how many stand there. */
const STRETCH = 40
function repeatedIn(words: readonly string[]): number {
  let most = 0
  for (let at = 0; at === 0 || at + STRETCH / 2 < words.length; at += STRETCH) {
    const some = words.slice(at, at + STRETCH)
    if (some.length < 5) continue
    const times = some.length / new Set(some).size
    if (at > 0 && times < 5) return 0
    most = at === 0 ? times : Math.min(most, times)
  }
  return most
}
/** The same few letters one after the other in one word: `asdasdasdasd`, `aaaaaaaaaaaa`. */
const AGAIN = /(?=(\p{L}{1,6}?)\1{4,})(?:\1)+/gu

/** Which part of a long text is read: a word of sense anywhere there is enough. */
function partOf(text: string): string {
  if (text.length <= ENOUGH) return text
  const part = ENOUGH / 3
  const middle = Math.floor((text.length - part) / 2)
  return `${text.slice(0, part)}\n${text.slice(middle, middle + part)}\n${text.slice(-part)}`
}

const FOR_A_NAME = 2.5

export function judgeSense(whole: string, model: SenseModel): SenseVerdict {
  const text = partOf(whole).replaceAll(SIGN, ' ').replaceAll('\u200B', '').trim()
  // nothing, or only what the area has hidden: there is no text to judge
  if (text === '') return fine('short')
  const broken = brokenIn(text)
  if (broken >= 0.3) return { sure: round(0.6 + broken * 0.36), why: 'broken' }

  const bare = text.replaceAll(PLACES, ' ')
  const words = [...bare.matchAll(WORDS)].map(([word]) => word)
  const letters = words.reduce((sum, word) => sum + word.length, 0)
  if (letters === 0 && !/\d/.test(text)) {
    const pictures = text.match(PICTURES)?.length ?? 0
    if (bare.trim() === '' && pictures === 0) return fine('data')
    if (pictures > 0) return pictures < 6 ? fine('short') : { sure: round(1 - 0.9 / pictures), why: 'pictures' }
    const signs = text.replaceAll(/\s+/g, '').length
    // `?`, `...`, `:-)`
    return signs < 5 ? fine('short') : { sure: round(1 - 0.6 / signs), why: 'signs' }
  }
  if (isData(text) || GENE.test(text)) return fine('data')
  if (letters <= 3) return repeats(text) ?? fine(isTable(text) ? 'table' : /\d/.test(text) ? 'number' : 'short')

  const small = words.map((word) => word.toLowerCase())
  if (small.length <= 3 && small.every((word) => LAUGHS.test(word) || WITHOUT_VOWELS.test(word))) return fine('short')
  const isForPrograms = isCode(text)
  const inRows = isTable(text)
  const times = repeatedIn(small)
  const again = repeats(small.join(' '))
  if (!isForPrograms && !inRows) {
    if (again) return again
    if (times >= 3) return { sure: round(1 - 1.5 / (times * times)), why: 'repeated' }
  }

  // of numbers of articles the letters say nothing, and neither do the few capitals before one: `EAN 4006381333931`
  let numbers = 0
  const rest = bare.replaceAll(NAMED_NUMBER, ' ').replaceAll(PIECES, (piece) => (isNumber(piece) ? (numbers++, ' ') : piece))
  const of = model.look(rest)
  if (of.words === 0) return fine('number')
  if (of.letters <= 3) return fine(numbers > 0 ? 'number' : 'short')
  if (isForPrograms) return fine('code')
  // from other countries come names that nobody here can spell. Fingers that run over the keys write few capitals
  const isName = words.length <= 4 && words.every((word) => /^\p{Lu}\p{Ll}/u.test(word)) && !/[.!?]$/.test(text)
  const sure = model.chance(of, isName ? FOR_A_NAME : 0)
  if (inRows && sure < 0.97) return fine('table')
  if (sure >= 0.5) return { sure: round(sure), why: 'random' }
  return { sure: round(sure), why: numbers > 0 && of.words <= 2 ? 'number' : letters <= 6 ? 'short' : isName ? 'name' : 'words' }
}

/** The same letters again and again are the greater part of it. */
function repeats(text: string): SenseVerdict | null {
  const all = text.replaceAll(/\s+/g, '')
  if (all.length < 8) return null
  const same = [...all.matchAll(AGAIN)].reduce((sum, [found]) => sum + found.length, 0) + (/^(.)\1+$/u.test(all) && !/\p{L}/u.test(all) ? all.length : 0)
  return same / all.length < 0.6 || (/^\d+$/.test(all) && all.length < 12) ? null : { sure: round(1 - 0.7 / Math.max(same, 1)), why: 'repeated' }
}
