/**
 * "Sales is the amount of all orders without the cancelled ones" (DRF-2). A model sometimes writes this sentence under its number and forgets it in the condition, and then every answer is too high and its
 * text says that it is not. Here a sentence is read for what it leaves out. Only the words next to the value count: "without tax" says nothing of orders that are cancelled. Pure.
 */
import { plainForm } from '@nexgile/agent-spec/writing'

const wordsAs = (words: readonly string[]): string => `(?<![\\p{L}\\p{M}])(?:${words.join('|')})(?![\\p{L}\\p{M}])`
/** In front of what is left out, in the form without accents. */
const BEFORE = [wordsAs([
  'without|excluding|except(?: for)?|excl|other than|apart from|not counting|not including|leaving out|but not|minus', 'ohne|ausser|ausgenommen|exklusive|exkl|abzuglich|nicht aber', 'sans(?: compter)?|hors|sauf|excepte|hormis|a l[’\']exception d(?:e|es|u)',
  'sin(?: contar)?|salvo|excepto|excluyendo|excluid[oa]s?|menos', 'senza|escluso|esclus[aie]|tranne|eccetto|salvo', 'sem(?: contar)?|exceto|excluindo|excluid[oa]s?', 'zonder|exclusief|behalve', 'bez|oprocz|z wyjatkiem|krome|okrem|s vyjimkou', 'без|кроме|крім|окрім|за исключением|за винятком|не считая',
  'utan|forutom|uden|undtagen|bortset fra|uten|unntatt|bortsett fra|ilman|paitsi|lukuun ottamatta', 'fara|cu exceptia|exceptand', 'kiveve', 'χωρισ|εκτοσ|πλην', 'ללא|בלי|למעט|מלבד|לא כולל', 'khong (?:bao gom|tinh|ke)|ngoai tru|tru', 'tanpa|kecuali|tidak termasuk|selain',
  'و?(?:دون|بدون|باستثناء|باستثنا|ما عدا|عدا|به جز|بجز|غير از)', 'को छोड़कर',
]), '不含|不包括|不包含|不计|除去|除了|扣除|剔除|排除|ไม่รวม|ยกเว้น'].join('|')
/** Behind it. */
const AFTER = [wordsAs([
  '(?:do|does|are|is) not (?:count(?:ed)?|included|part of it)|don[’\']t count|(?:are|is) left out|(?:are|is) excluded|excluded|not included', 'zahl(?:en|t) nicht(?: mit)?|nicht (?:mit ?)?(?:gezahlt|enthalten|eingerechnet)|ausgeschlossen|ausgenommen|bleib(?:en|t) aussen vor|fallen heraus',
  'ne (?:comptent|compte|sont|est) pas|(?:sont|est) exclue?s?|exclue?s?|non comprise?s?', 'no (?:se )?(?:cuentan?|incluyen?)|(?:quedan?|estan?) excluid[oa]s?|excluid[oa]s?', 'non (?:contano|conta|sono compres[ie]|e compres[oa])|esclus[oaie]',
  'nao (?:contam?|sao contad[oa]s|entram?)|(?:sao|estao) excluid[oa]s?|excluid[oa]s?', 'tellen? niet(?: mee)?', 'nie (?:licza sie|sa liczone)', 'не (?:считаются|учитываются|входят)', 'haric|disinda|sayilmaz|sayilmiyor|dahil degil(?:dir)?', 'nelkul|kivetelevel|nem szamit(?:anak)?', 'को छोड़कर|के बिना|के अलावा',
]), 'を?除[いくき]|を?除外|以外|[はを]含[まみめ][なずせ]|[はを]含まれ[なまず]|[はを]含みません|を?控除|[は]?対象外|抜き|を?(?:제외|빼고|뺀)|[은는]?포함(?:하지|되지) 않|除外|不计|不算|不包括|不包含'].join('|')
/** So much can stand between the two: "without the orders that were cancelled", "취소된 주문을 제외한". No comma, for behind one something else begins. */
const BETWEEN = '[^,;:.!?、，；：。！？\\n]'

const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
const IS_SPACED = /^[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]+$/u
/** The word as it can stand in a sentence, with another ending where words have spaces: "cancelled", "stornierte" for "storniert", "الملغاة" for "ملغى". */
function inSentence(value: string): string | null {
  const plain = plainForm(value).trim()
  if (!/\p{L}/u.test(plain)) return null
  if (!IS_SPACED.test(plain)) return [...plain].length < 2 ? null : escaped(plain)
  if (plain.length < 4) return null
  const stem = plain.length >= 6 ? plain.replace(/(?:e[nrsm]?|[oa]s?|s)$/u, '') : plain
  return `(?<![\\p{L}\\p{M}])(?:ال|ה|ש)?${escaped(stem.replace(/(?<=\p{L}{3})[ىيةهהη]$|(?<=\p{L}{5})[оаыиія]$/u, ''))}[\\p{L}\\p{M}]{0,3}(?![\\p{L}\\p{M}])`
}
/** Whether a sentence speaks of what has this value, in whatever form: "취소된 주문" of "취소", "les commandes annulées" of "Annulé", "Stornorechnungen" of "Storno". "Unpaid" is not "paid". */
export function speaksOf(sentence: string, value: string): boolean {
  if (IS_SPACED.test(value) && [...value].length >= 3 && new RegExp(`(?<![\\p{L}\\p{M}])${escaped(value)}`, 'u').test(sentence)) return true
  const word = inSentence(value)
  return word !== null && new RegExp(word, 'u').test(plainForm(sentence))
}
/** Whether this sentence leaves out what has this value: a state such as "cancelled", or the word that people have for its code. */
export function leavesOutIn(sentence: string, value: string): boolean {
  const word = inSentence(value)
  if (word === null) return false
  return new RegExp(`(?:${BEFORE})${BETWEEN}{0,40}?${word}|${word}${BETWEEN}{0,24}?(?:${AFTER})`, 'u').test(plainForm(sentence))
}
/** Whether a sentence leaves out anything at all, in any of these languages. */
export const leavesSomethingOut = (sentence: string): boolean => new RegExp(`${BEFORE}|${AFTER}`, 'u').test(plainForm(sentence))
