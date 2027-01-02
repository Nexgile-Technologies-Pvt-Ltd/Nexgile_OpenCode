/**
 * "What did we sell of each product group in 2026, in euros?" was answered with the number of pieces, because the map had no turnover of products (#2481). The question says a currency and the number
 * says what it counts, so a program sees that these are two things.
 */
import { CURRENCIES, isMoney, nameWords } from '@nexgile/agent-spec/names'

const SIGN = '[€$£¥￥₩₹₽₺₴]|US\\$|zł|Kč'
const WORD = 'euros?|(?:us[- ]?)?dollars?|d[oó]lar(?:es)?|dollari|pound sterling|pfund sterling|(?:schweizer )?franken|francs?|franchi|yen|yuan|renminbi|rupees?|kronen|kronor|kroner'
// one letter for a currency is the end of many other words, such as that of the hospital and of the employee
const IN_ASIA = 'ユーロ|ドル|ポンド|(?<!\\p{Script=Han})円|日本円|유로|달러|파운드|(?<!\\p{Script=Hangul})[엔원]|欧元|美元|英镑|日元|人民币|(?<!\\p{Script=Han})元'
const IN_HINDI = '(?:यूरो|डॉलर|रुपय[ेोा]ं?|रुपए|पाउंड|येन)'
const IN_ARABIC = '(?:يورو|دولار(?:ات)?|جنيه(?:ات)?|ريال(?:ات)?|درهم|دينار|ليرة)'
const CODE = [...CURRENCIES].map((code) => code.toUpperCase()).join('|')
/** "in euros", "in Tsd. Euro", "en milliers d'euros", "in T€". */
const MANY = "(?:(?:full|whole|ganzen|thousands?|millions?|tausend|tsd\\.?|t|k|m|millionen|mio\\.?|milliers|mill?ones|mila|milioni|milhares|milh[oõ]es)[ -]?(?:of |de |di |d['’])?)?"
const SAID: readonly RegExp[] = [
  new RegExp(`(?<![\\p{L}\\p{N}])(?:in|en|em) ${MANY}(?:${SIGN}|(?:${WORD})(?![\\p{L}\\p{N}-]))`, 'iu'),
  // "to try" and "the cop" are no currencies
  new RegExp(`(?<![\\p{L}\\p{N}])(?:[Ii]n|[Ee][nm]) (?:k|T)?(?:${CODE})(?![\\p{L}\\p{N}-])`, 'u'),
  new RegExp(`\\(\\s?(?:${SIGN}|${CODE}|${WORD}|${IN_ASIA})\\s?\\)`, 'u'),
  // "how many euro pallets" wants the pallets
  new RegExp(`(?<![\\p{L}\\p{N}])(?:how many (?=\\S+s )|wie ?viele? |combien d['’]|cu[aá]ntos |quanti |quantos )(?:${WORD})(?![\\p{L}\\p{N}-])`, 'iu'),
  new RegExp(`(?:${IN_ASIA})(?:建て|単位|で(?!き)|으로|로|단위|为单位|计)`, 'u'), new RegExp(`[以按用](?:${IN_ASIA}|元)`, 'u'),
  new RegExp(`(?<![\\p{L}\\p{M}])${IN_HINDI} में(?![\\p{L}\\p{M}])`, 'u'), new RegExp(`(?<!\\p{L})بال${IN_ARABIC}(?!\\p{L})`, 'u'),
]
/** "How many invoices did we write in euros?" wants the invoices. */
const A_COUNT = /(?<!\p{L})(?:how many|number of|wie ?viele|anzahl|combien d(?:e|es|['’])|nombre d(?:e|['’])|cu[aá]nt[oa]s|n[uú]mero d[eio]|quant[ie]|quant[oa]s)(?!(?<=\p{L})\p{L})|何件|何個|いくつ|몇|多少[个個件张張]|कितने (?!का|की|के)|(?<!\p{L})(?:عدد|كم \p{L}+(?:ًا|اً|(?<!ن)ا)(?!\p{L}))/iu
const OF_MONEY = new RegExp(`${SIGN}|(?<![\\p{L}\\p{N}])(?:k|t)?(?:${CODE}|${WORD})(?![\\p{L}\\p{N}])|${IN_ASIA}|${IN_HINDI}|${IN_ARABIC}`, 'iu')

/** What the question says of money, when the number that came has a unit and that is none. Null: nothing to say. */
export function moneyNotCounted(question: string, unit: string | null): string | null {
  if (unit === null || unit.trim() === '' || OF_MONEY.test(unit) || nameWords(unit).some(isMoney)) return null
  const text = question.replace(/\s+/g, ' ')
  const [said] = SAID.flatMap((one) => one.exec(text)?.[0].trim() ?? [])
  if (said === undefined) return null
  const without = text.replace(said, ' ')
  return A_COUNT.test(without) ? null : said
}
