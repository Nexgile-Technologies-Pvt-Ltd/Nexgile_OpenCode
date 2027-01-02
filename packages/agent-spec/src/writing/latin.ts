/**
 * Names in Latin letters, for an id or the name of a field: "고객" is `gogaek`, "Заказ" is `zakaz`, "キャンペーン" is `kyanpen`. Without it every table of a Korean company is called `object-2`, and a person
 * reads `field_7` in a formula. Only writings that say how a word sounds. Chinese signs do not, so they stay, and so do the signs of Japanese beside them: of "返品リスト" only "risuto" would be left.
 */

/** As passports write them (ELOT 743), two letters that are one sound first. */
export const GREEK_PAIRS: ReadonlyArray<readonly [RegExp, string]> = [[/ου/g, 'ou'], [/αυ(?=[θκξπστφχψ]|$)/g, 'af'], [/αυ/g, 'av'], [/ευ(?=[θκξπστφχψ]|$)/g, 'ef'], [/ευ/g, 'ev'], [/γγ/g, 'ng'], [/γξ/g, 'nx'], [/γχ/g, 'nch'], [/(?<!\p{L})μπ/gu, 'b']]
/** The same for one letter, with those of Cyrillic as ICAO 9303 has them. */
export const GREEK_AND_CYRILLIC: Readonly<Record<string, string>> = {
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'i', і: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'iu', я: 'ia',
}

// The Revised Romanization of Korean, one syllable after the other: what its rules change between two of them is left out
const [FIRST, MIDDLE, LAST] = [
  'g kk n d tt r m b pp s ss - j jj ch k t p h', 'a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i', '- k k k n n n t l k m l l l p l m p p t t ng t t k t p t',
].map((list) => list!.split(' ').map((sound) => (sound === '-' ? '' : sound))) as [string[], string[], string[]]
const syllable = (sign: string): string => {
  const at = sign.codePointAt(0)! - 0xac00
  return FIRST[Math.floor(at / 588)]! + MIDDLE[Math.floor((at % 588) / 28)]! + LAST[at % 28]!
}

// Hepburn, without the signs for long vowels
const ROWS: Readonly<Record<string, string>> = {
  あ: 'a i u e o', か: 'ka ki ku ke ko', が: 'ga gi gu ge go', さ: 'sa shi su se so', ざ: 'za ji zu ze zo', た: 'ta chi tsu te to', だ: 'da ji zu de do', な: 'na ni nu ne no', は: 'ha hi fu he ho', ば: 'ba bi bu be bo',
  ぱ: 'pa pi pu pe po', ま: 'ma mi mu me mo', ら: 'ra ri ru re ro',
}
const SIGNS: Readonly<Record<string, string>> = {
  あ: 'あいうえお', か: 'かきくけこ', が: 'がぎぐげご', さ: 'さしすせそ', ざ: 'ざじずぜぞ', た: 'たちつてと', だ: 'だぢづでど', な: 'なにぬねの', は: 'はひふへほ', ば: 'ばびぶべぼ', ぱ: 'ぱぴぷぺぽ', ま: 'まみむめも', ら: 'らりるれろ',
}
const KANA = new Map<string, string>([
  ...Object.entries(SIGNS).flatMap(([row, signs]) => { const sounds = ROWS[row]!.split(' '); return [...signs].map((sign, at) => [sign, sounds[at]!] as const) }),
  ['や', 'ya'], ['ゆ', 'yu'], ['よ', 'yo'], ['わ', 'wa'], ['を', 'o'], ['ん', 'n'], ['ゔ', 'vu'], ['ー', ''],
])
/** A small sign behind another one changes its vowel: きゃ is "kya", しゃ "sha", ファ "fa". */
const SMALL: Readonly<Record<string, string>> = { ゃ: 'ya', ゅ: 'yu', ょ: 'yo', ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o' }
function ofKana(run: string): string {
  const signs = [...run.replace(/[ァ-ヴ]/gu, (sign) => String.fromCodePoint(sign.codePointAt(0)! - 0x60))]
  let latin = ''
  let isDouble = false
  for (const sign of signs) {
    const small = SMALL[sign]
    if (sign === 'っ') { isDouble = true; continue }
    if (small !== undefined) {
      const isOfI = /(?:sh|ch|j)i$/.test(latin)
      latin = latin.replace(/[iueo]$/, '') + (isOfI ? small.replace('y', '') : small)
      continue
    }
    const sound = KANA.get(sign) ?? ''
    latin += (isDouble && /^[^aiueon]/.test(sound) ? (sound.startsWith('ch') ? 't' : sound[0]!) : '') + sound
    isDouble = false
  }
  return latin
}

const IS_OTHER = /[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Greek}\p{Script=Cyrillic}]/u
/** A text with its Korean, Japanese, Greek and Cyrillic words in small Latin letters. Every other sign stays as it is. */
export function inLatin(text: string): string {
  if (!IS_OTHER.test(text)) return text
  let latin = text.normalize('NFKC').replace(/[가-힣]/gu, syllable)
  if (!/\p{Script=Han}/u.test(latin)) latin = latin.replace(/[ぁ-ゔァ-ヴー]+/gu, ofKana)
  // the accents of Greek are gone first, so that a pair of letters is found in spite of them
  if (/[\p{Script=Greek}\p{Script=Cyrillic}]/u.test(latin)) {
    latin = latin.replace(/[\p{Script=Greek}\p{Script=Cyrillic}\p{M}]+/gu, (run) => GREEK_PAIRS.reduce((word, [pair, sound]) => word.replace(pair, sound), run.toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '')).replace(/[\p{Script=Greek}\p{Script=Cyrillic}]/gu, (letter) => GREEK_AND_CYRILLIC[letter] ?? letter))
  }
  return latin
}
