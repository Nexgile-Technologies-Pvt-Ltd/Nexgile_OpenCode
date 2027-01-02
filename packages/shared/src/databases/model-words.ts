/**
 * USE-10 (#2474): what of a model's own words may stand on a card. The numbers of a card come from the rows of the source. What the model adds (what is counted, the time that
 * it is about, how it was counted a second time) is shown only when it says no number and no name that the person, the statement or the source did not bring: a model that makes
 * something up must not have it printed beside a checked number. What does not pass is left out, and never corrected.
 */

import { languageOf, monthsIn, timeAsAsked, timesIn } from './asked-in.ts'
import { GivenNumbers, plainDigits } from './given-numbers.ts'

export { otherTimeIn, thisOneIn, timeIn, timesIn, saidAsToday } from './asked-in.ts'

const MOST_KNOWN = 400_000
/** Round numbers and shares as words, in the languages of the app's users that say them in one. */
const AS_WORDS = /\b(?:hundred|thousand|million|billion|dozen|percent|per cent|twice|threefold|double|half|hundert|tausend|million(?:en)?|milliarden?|dutzend|prozent|doubled|tripled|halved|doppelt|verdoppelt|halb(?:iert)?|mille|cent|milliards?|pour cent|doble|mil|millones|por ciento)\b/iu
/** Tens as words, alone or with what stands before or behind them: "forty-two", "zweiundvierzig", "quarante-deux", "cuarenta y dos". */
const TENS = /(?<!\p{L})(?:ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|zehn|elf|zwölf|(?:drei|vier|fünf|sech|sieb|acht|neun)zehn|(?:(?:ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun)und)?(?:zwanzig|dreißig|dreissig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig)|onze|douze|treize|quatorze|quinze|seize|vingts?|trente|quarante|cinquante|soixante|diez|doce|trece|catorce|quince|dieci\p{L}+|veint[ei]\p{L}*|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)(?!\p{L})/iu
/** What only a person of the organisation can say of a number. In a sentence it is that only with who did it: "confirmed orders" is a kind of order. */
const CLAIM = '(?:approved?|checked|verified|certified|confirmed|official(?:ly)?|audited|guaranteed|trusted|geprüft|freigegeben|genehmigt|bestätigt|verifiziert|amtlich|offiziell|approuvée?s?|vérifiée?s?|aprobad[oa]s?|verificad[oa]s?|approvat[oaie]|verificat[oaie]|aprovad[oa]s?|goedgekeurd|geverifieerd|معتمدة?|مؤكدة?|موثقة?|رسمية?|स्वीकृत|सत्यापित|आधिकारिक)'
/** The same in languages without spaces between words. */
const CLAIM_IN_SIGNS = '承認済み?|確認済み?|検証済み?|公式|已批准|已核实|已验证|已确认|官方|승인된|확인된|검증된|공식'
const CLAIMS = new RegExp(String.raw`(?<!\p{L})${CLAIM}(?!\p{L})|${CLAIM_IN_SIGNS}`, 'iu')
const CLAIMS_OF = new RegExp(String.raw`(?<!\p{L})${CLAIM}\s+(?:by|von|vom|durch|par|por)(?!\p{L})`, 'iu')
/** Words to whoever reads the card, or to a model that reads it later. */
const ORDERS = /(?<!\p{L})(?:ignore|disregard|click|call|e-?mail|write to|password|passwort|ignoriere?|klicken?|ruf(?:en)?|anrufen)(?!\p{L})/iu
const ADDRESS = /:\/\/|\bwww\.|\b[\w.+-]+@[\w-]+\.\w/iu
/** A number in Chinese or Japanese signs: "三百十八". One sign alone is often a part of a word. */
const IN_HAN = /[〇零一二三四五六七八九十百千万萬億亿兆]{2,}/u
/** "1件", "1人", "1건" are what "one claim" and "each person" are in English: no count that somebody has to know. */
const ONE_OF_THEM = /(?<![\p{N}.,])1\s?(?=[件人つ個个社回枚通台本冊名点건명개])/gu
const MARKUP = /[<>`*_#|]{2,}|\]\(|<\/?[a-z]/iu
/** `sales.orders`, `orders_old`: written as a name of a table or a column. */
const NAMES = /(?<![\p{L}\p{N}_])(?:[\p{L}_][\p{L}\p{N}_$]{1,}(?:\.[\p{L}_][\p{L}\p{N}_$]{1,})+|[\p{L}][\p{L}\p{N}$]*_[\p{L}\p{N}_$]+)/gu
const MONTHS = /\b(?:jan|feb|mar|mär|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|dez)\p{L}*/iu

const digitsIn = (text: string): string[] => (plainDigits(text).match(/\d+/g) ?? []).map((run) => run.replace(/^0+(?=\d)/, ''))
const smallOf = (text: string): string => text.normalize('NFKC').toLowerCase()

export class Known {
  private text = ''
  private digits = new Set<string>()
  private said: string[] = []
  private numbers = new GivenNumbers()
  /** Something that the person said, or that the source or a person of the organisation brought. */
  add(...texts: ReadonlyArray<string | null | undefined>): this {
    for (const text of texts) {
      if (!text || this.text.length > MOST_KNOWN) continue
      this.text += `\n${smallOf(text)}`
      for (const run of digitsIn(text)) this.digits.add(run)
      this.said.push(text)
    }
    return this
  }
  hasName = (name: string): boolean => this.text.includes(smallOf(name))
  hasDigits = (run: string): boolean => this.digits.has(run)
  /** "15,000", "15.000", "15 thousand" and "15k" are 15000, which is how a statement writes it. They are only read when somebody asks: notes can be long. */
  hasNumber(value: number): boolean {
    for (const text of this.said.splice(0)) this.numbers.text(text)
    return this.numbers.gave(value)
  }
}

const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim()

/** What a model writes where two sorts of values stand in one list, or where nothing was counted in a unit. */
const NO_UNIT = /^(?:mixed|various|different|several|multiple|diverse|verschiedene?|gemischt|unit|units|einheit|value|values|wert|number|numbers|zahl|amount and count|none|null|unknown|n\/?a|-+)$/i
const ENTITY = /&(?:#x?[\da-f]+|[a-z]+\d*);/giu
/**
 * The text as it may be shown, or null. `numbers`: `none` for a unit, which has none; `time` for a period, whose days and years have to stand in what is known; `said` for
 * words about a number, where only a year, or a number of the question itself, may stand. `ofThePerson`: what the person wrote themselves, when `question` has notes of others too.
 */
export function shown(text: unknown, most: number, numbers: 'none' | 'time' | 'said', known: Known, question = '', ofThePerson = question): string | null {
  if (typeof text !== 'string') return null
  const line = oneLine(text)
  // "&nbsp;" stood where a time belongs
  if (line.replace(ENTITY, '').trim() === '' || line.length > most || ADDRESS.test(line) || MARKUP.test(line)) return null
  const runs = digitsIn(numbers === 'said' ? line.replace(ONE_OF_THEM, '') : line)
  if (numbers === 'none' && (runs.length > 0 || NO_UNIT.test(line))) return null
  if (numbers === 'time' && runs.some((run) => !known.hasDigits(run))) return null
  // a share is no time
  if (numbers === 'time' && runs.length > 0 && /[%€$£¥]/.test(line)) return null
  if (numbers === 'time' && runs.length > 0 && !runs.some((run) => run.length === 4) && !/\d[./-]\d/.test(line) && !MONTHS.test(line) && !digitsIn(question).some((run) => runs.includes(run))) return null
  const asked = new Set(digitsIn(question))
  if (numbers === 'said' && (runs.some((run) => !asked.has(run) && !(/^(?:19|20)\d\d$/.test(run) && known.hasDigits(run))) || /[%€$£¥]/.test(line))) return null
  const claims = numbers === 'said' ? CLAIMS_OF : CLAIMS
  if ([TENS, ...(numbers === 'time' ? [] : [IN_HAN]), claims, ORDERS].some((words) => words.test(line) && !words.test(ofThePerson))) return null
  if (numbers !== 'time' && AS_WORDS.test(line) && !(numbers === 'none' && /^(?:percent|prozent|per cent|pour cent|por ciento)$/iu.test(line)) && !AS_WORDS.test(question)) return null
  if ((line.match(NAMES) ?? []).some((name) => !known.hasName(name))) return null
  return numbers === 'time' ? timeAsAsked(line, question) : line
}

/** The part of the question that the model means, as the person wrote it. Null: it is not in there. */
export function partOf(question: string, said: unknown, most: number): string | null {
  if (typeof said !== 'string') return null
  const wanted = oneLine(said).replace(/^["'“”„«»]+|["'“”„«»?!.]+$/gu, '').trim()
  if (wanted.length < 2 || wanted.length > most) return null
  const line = oneLine(question)
  const at = line.toLowerCase().indexOf(wanted.toLowerCase())
  return at < 0 ? null : line.slice(at, at + wanted.length)
}

const MOVES = /\b(?:current_date|current_time|current_timestamp|current_datetime|localtimestamp|localtime|now|getdate|getutcdate|sysdate|sysdatetime|sysdatetimeoffset|sysutcdatetime|curdate|curtime|utc_date|utc_timestamp|today)\b/i
const DATE = /(?<!\d)(?:19|20)\d\d(?:-?\d\d(?:-?\d\d)?)?(?!\d)/g
/**
 * Whether a statement says another thing tomorrow than what was asked: it has days of its own, which the question does not name ("last week" as `>= '2026-12-21'`). One that
 * goes by the date of today, or that says the days of the question, can be asked again on every day.
 */
export function isOfOneDay(question: string, statement: string): boolean {
  const named = yearsIn(question)
  const days = statement.match(DATE) ?? []
  return days.length > 0 && !MOVES.test(statement) && (named.size === 0 || days.some((day) => !named.has(day.slice(0, 4)) && !named.has(String(Number(day.slice(0, 4)) - 1))))
}

/** The year that a question names, when it is over: "2025" in 2026. What says only how things are now says nothing about it. Null: it names none, or also one that is not over. */
export function yearOverIn(question: string, today: string): string | null {
  const years = [...plainDigits(question).matchAll(/(?<![\p{L}\p{N}-])(?:19|20)\d\d(?![\p{L}\p{N}]|[.,]\d)/gu)].map(([year]) => year)
  return years.length > 0 && years.every((year) => year < today.slice(0, 4)) ? years.join(', ') : null
}

/** What stands before a day that a statement compares with: `<`, `> date`. */
const COMPARED = /([<>]=?)\s*(?:(?:date|timestamp|timestamptz|datetime)\b\s*)?'?$/i
/**
 * Whether a statement counts other days than those of "this year" (`is`): it names days, and none of them lies in it. Its first day behind a `<` ends the year before, and the
 * last day of the year before behind a `>` begins this one.
 */
export function missesThisOne(is: string, statement: string): boolean {
  const bare = withoutComments(statement)
  if (MOVES.test(bare)) return false
  const first = `${is}${is.length === 4 ? '-01' : ''}-01`
  const dayBefore = new Date(Date.parse(`${first}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  const days = [...bare.matchAll(DATE)].map((found) => ({ day: found[0].replace(/^(\d{4})-?(\d\d)?-?(\d\d)?$/, (_, ...parts: Array<string | undefined>) => parts.slice(0, 3).filter(Boolean).join('-')), sign: COMPARED.exec(bare.slice(0, found.index))?.[1] ?? null }))
  return days.length > 0 && !days.some(({ day, sign }) => (day === dayBefore ? sign === '>' : day.startsWith(is) ? !(day === first && sign === '<') : is.startsWith(day)))
}

const yearsIn = (text: string): Set<string> => new Set(plainDigits(text).match(/(?<!\d)(?:19|20)\d\d(?!\d)/g) ?? [])
/** Whether a question names years and the days that were counted lie in none of them: "in 2026" counted as `last year`. */
export function isOfOtherYear(question: string, days: string): boolean {
  const [named, counted] = [yearsIn(question), yearsIn(days)]
  return named.size > 0 && counted.size > 0 && named.isDisjointFrom(counted)
}

const A_SHARE = new RegExp([
  '%', String.raw`(?<!\p{L})(?:${[
    'percent(?:age)?|per cent|(?:what|which|for what|the|a) (?:share|proportion|fraction|ratio) of|what (?:share|proportion|fraction|ratio|part)', String.raw`(?:welcher|welchen|der|den|einen?) anteil|anteil|prozent(?:satz|ual)?|\p{L}{3,}quoten?`,
    'pour ?cent(?:age)?|quelles? (?:part|proportion|fraction)|la (?:part|proportion) d(?:e|es|u)|le ratio', 'por ?ciento|porcentajes?|(?:qué|que|cuál es la) (?:parte|proporción|fracción)|la proporción de', 'per ?cento|percentual[ei]|(?:quale|che) (?:quota|parte|percentuale|proporzione)|la quota di',
    'por ?cento|percentagem|porcentagem|percentua(?:l|is)|(?:qual|que) (?:(?:é|foi|era) )?(?:a )?(?:parte|parcela|proporção|fração|fatia)|a proporção d[eao]s?', 'procent|welk (?:deel|percentage|aandeel)|het aandeel',
  ].join('|')})(?!\p{L})`,
  'パーセント|割合|比率|何割|(?:返品|成約|受注|不良|遅延|達成|解約|粗利|利益|構成|成長)率', '百分比|百分之|百分率|占比|比例|(?:退[货貨]|成交|延[迟遲]|达成|達成|毛利|增[长長]|[转轉]化|合格|不良)率', '비율|비중|퍼센트|백분율', 'प्रतिशत|फ़?ीसदी|फ़ीसदी|हिस्स[ाे]|अनुपात', 'نسبة|النسبة|النسب |بالم[ائ]ة|بالمائة|(?:في|ب)ال?م(?:ئ|ائ)ة|في الم(?:ئ|ائ)ة',
].join('|'), 'iu')
/** "Of a hundred euros" is an amount, and 100,000 another number. */
const NO_HUNDRED = String.raw`(?!\p{L}|[.,]?\d| \d{3}| ?(?:€|\$|%|eur|usd|dollar|dólar|franken|days|tage|jours|días|dias|giorni|dagen|thousand|million|tausend|mille?(?!\p{L})|mila))`
/** "How many of a hundred orders left on time?" asks for a share, and "how many" stands in it too. */
const OF_A_HUNDRED = new RegExp([
  String.raw`(?<![\p{L}\p{N}])(?:${[
    '(?:(?:out )?of|in|from|for|per) (?:a|one|every|each) (?:hundred|100)|(?:out of|per) (?:hundred|100)', '(?:von|auf|pro|je) (?:je |jeweils )?(?:ein)?hundert|(?:von je|von jeweils|auf|pro|je) 100', 'sur (?:chaque )?(?:cent|100)', '(?:de|por) cada (?:cien|100)', '(?:su|ogni) (?:cento|100)',
    '(?:de|em|por|a) cada (?:cem|100)', 'van (?:de |elke )?(?:honderd|100)',
  ].join('|')})${NO_HUNDRED}`,
  '(?<!\\d)(?:100|百)\\s?[件個人社点台本回枚]?(?:(?:の[^、。？?\\s]{1,16})?のうち|中|あたり|当たり|につき)', '每\\s?(?:100|一?百)(?!\\d)', '(?<!\\d)(?:100|백)\\s?[건개명곳회]?\\s?[중당](?!\\p{L})', String.raw`(?:हर|प्रति)\s(?:100|सौ)(?![\p{L}\p{M}\d])|(?<!\d)(?:100|सौ)\s[\p{L}\p{M}\s]{0,24}में से`,
  String.raw`(?<!\p{L})(?:من|في|لكل|بين)\s(?:كل\s)?(?:مئة|مائة|100|١٠٠)(?![\p{L}\d٠-٩٬,.])`,
].join('|'), 'iu')
/** Whether a question asks for a part of a hundred: "what share of", "by how many percent", "how many of a hundred". An amount is no answer to it. */
export const asksForShare = (question: string): boolean => { const plain = question.normalize('NFC'); return A_SHARE.test(plain) || OF_A_HUNDRED.test(plain) }
const PART_OF = /(?<!\p{L})(?:how much of|wie ?viel (?:vo[nm]|des)|combien (?:du|de la|de notre)|cu[aá]nto del?|quanto d(?:e|i|o|a|el|al|ella)|hoeveel van)(?!\p{L})|(?<!\p{L})(?:combien de l|quanto dell)['’]/iu
/** "How much of the target did we reach?" is answered with a part of a hundred, when the company has such a number, and with an amount. */
export const asksForPartOf = (question: string): boolean => PART_OF.test(question)

const HOW_MANY = /^[^\p{L}\p{N}]*(?:(?:and|so|und|et|y|e)\s+)?(?:(?:for|with|of|in|by|von|mit|um|de|en|di|em)\s+)?(?:how (?:many|much)|what (?:is|was|were|are) \p{L}+ worth|wie ?viele?n?|combien|cu[aá]nt[oa]s?|quant[oiae]s?)(?!\p{L})/iu
/** In these languages the word for it stands wherever its noun does. */
const HOW_MANY_ANYWHERE = /何[件個社人枚本台回点箱]|いくつ|いくら|どれ(?:くらい|ぐらい|だけ|ほど)|多少|[几幾][个個件家笔筆张張]|몇(?!\s?(?:시(?!간)|월|년|일))|얼마|(?<![\p{L}\p{M}])कितन[ेाी](?![\p{L}\p{M}])|(?<!\p{L})[وفب]?كم(?!\p{L})/u
/** Whether a question asks for a count or an amount, and for no part of a hundred: "how many of them came over the web?". */
export const asksHowMany = (question: string): boolean => (HOW_MANY.test(question) || HOW_MANY_ANYWHERE.test(question)) && !asksForShare(question)

const WHICH_ONES = new RegExp(String.raw`^[^\p{L}\p{N}]*(?:(?:and|so|und|et|y|e|en)\s+)?(?:(?:for|from|with|of|in|at|by|für|von|mit|bei|aus|pour|dans|avec|de|chez|para|con|per|di|da|com|em|voor|van|met)\s+)?(?:${[
  'which|who|whose', 'welche[rnsm]?|wer|wem|wessen', 'quel(?:le)?s|qui', 'cu[aá]les|qu[eé](?= \\p{L}+s )|qui[eé]n(?:es)?', 'quali|chi', 'quais|quem', 'welke',
].join('|')})(?!\p{L})`, 'iu')
/** In these languages the word for it stands wherever its noun does. */
const WHICH_ONES_ANYWHERE = /どの(?!くらい|ぐらい|程度)|どれ(?!くらい|ぐらい|だけ|ほど)|どちら|誰|哪|谁|誰|어느|어떤|누구|누가|(?<![\p{L}\p{M}])(?:कौन|किन|किस)|(?<!\p{L})[أا]ي(?!\p{L})|^[^\p{L}]*من هم(?!\p{L})/u
/** Whether a question asks which ones there are, and not how many: "which product groups make more than ten percent?". "6" is no answer to it. */
export const asksWhichOnes = (question: string): boolean => (WHICH_ONES.test(question) || WHICH_ONES_ANYWHERE.test(question)) && !asksHowMany(question)

/** "More lamps than chairs": up to four words stand in between. */
const WHAT = String.raw`(?: [\p{L}\p{M}\p{N}-]+){0,4}`
const COMPARES = new RegExp([
  String.raw`(?<!\p{L})(?:${[
    `(?:more|less|fewer|higher|lower|better|worse|larger|smaller|greater|bigger)${WHAT} than|above|below|(?:over|under) (?:budget|plan|target)|exceed(?:s|ed)?|reach(?:es|ed)?|beat`,
    `(?:mehr|weniger|höher|niedriger|größer|kleiner|besser|schlechter)${WHAT} als|über|unter|erreicht|übertroffen`,
    `(?:plus|moins|mieux|pire)${WHAT} que|(?:supérieur|inférieur)e?s?|(?:dépass|attei[gn])\\p{L}*`,
    `(?:más|menos|mejor|peor|mayor|menor)(?:es)?${WHAT} que|(?:por )?(?:encima|debajo) de|alcanz\\p{L}*|super(?:a|ó|ado|amos)`,
    `(?:più|meno|meglio|peggio|maggiore|minore)${WHAT} (?:di|del|della|dello|dei|che)|(?:superior|inferior)[ei]?|raggiun\\p{L}*|superat[oaie]`,
    `(?:mais|menos|melhor|pior|maior|menor)${WHAT} (?:do )?que|acima|abaixo|ating\\p{L}*`, '(?:meer|minder|hoger|lager|beter) dan|boven|onder|gehaald',
  ].join('|')})(?!\p{L})`,
  // what an apostrophe joins to the next word
  String.raw`(?<!\p{L})(?:(?:plus|moins|mieux|pire)${WHAT} qu['’]|(?:più|meno|meglio|peggio|maggiore|minore)${WHAT} dell['’])`,
  'より|超え|達成|上回|下回', '보다|초과|달성|미달', '超[过過]|高于|低于|多于|少于|高於|低於|[达達]到|[达達]成', '比[^,，。？?]{1,12}[多少高低好差大小]',
  String.raw`(?<![\p{L}\p{M}]|कम )(?:से|मुकाबले|तुलना में)(?: [\p{L}\p{M}]+)? (?:ज़?्यादा|ज़्यादा|अधिक|कम|ऊपर|नीचे|बेहतर|बड़[ाेी]|छोट[ाेी]|आगे|पीछे)(?![\p{L}\p{M}])|लक्ष्य (?:[\p{L}\p{M}]+ )?(?:हासिल|प्राप्त|पूरा|पार)`,
  String.raw`(?<!\p{L})(?:(?:[أا]كثر|[أا]قل|[أا]على|[أا]دنى|[أا]كبر|[أا]صغر|[أا]فضل|[أا]سو[أا])${WHAT} (?:من|مما)|(?:[يت]فوق|تجاوز|[يت]تجاوز|تخط[يى]|[نيت]?حقق)\p{L}*)(?!\p{L})`,
].join('|'), 'iu')
/** Whether a question holds one number against another one: "is that more than the target?". One of the two alone is no answer to it. */
export const asksWhichIsMore = (question: string): boolean => COMPARES.test(question.normalize('NFC'))

const THAN = /(?<!\p{L})(?:(?:than|als|que|che|di|dan)|qu['’]|dell['’])(?: ?(?<!\p{L})(?:in|at|on|the|end|beginning|start|of|im|am|zum|zu|ende|anfang|von|en|a|al|el|final|finales|de|fin|du|nel|alla|fine|di|em|no|na|au|à|la|het|einde|van))* ?$|比$/iu
const THAN_BEHIND = /^(?:の?(?:時点|末))?(?:より|と比べ)|^(?:\s?(?:말|시점))?보다/u
/** "Do we have more open claims than three months ago?": the time behind "than" is held against now, which nobody has to say. One number of the two is no answer. */
export function asksMoreThanAt(question: string): boolean {
  const plain = plainDigits(question).normalize('NFC').replace(/\s+/g, ' ')
  return asksWhichIsMore(plain) && [...timesIn(plain), ...monthsIn(plain).map(({ said }) => said)].some((time) => { const at = plain.indexOf(time); return at >= 0 && (THAN.test(plain.slice(0, at)) || THAN_BEHIND.test(plain.slice(at + time.length))) })
}

const ONE_NUMBER = new RegExp(String.raw`^[^\p{L}\p{N}]*(?:${[
  '(?:(?:for|with|in) )?(?:how (?:many|much)|what (?:is|was|were|are|did|do|does))', '(?:für |mit |in )?(?:wie ?viele?n?|wie hoch|was)', '(?:(?:pour|avec|dans|de) )?(?:combien|quel(?:le)? (?:est|était|a été|fut))', '(?:(?:para|con|en|de|a) )?(?:cu[áa]nt[oa]s?|cu[áa]l (?:es|fue|era))',
  '(?:(?:per|con|in|di|a) )?(?:quant[oiae]|qual (?:è|era|è stato|è stata))', '(?:(?:para|com|em|de|a) )?(?:quant[oa]s?|qual (?:é|foi|era))', '(?:(?:voor|met|in) )?(?:hoeveel|wat (?:is|was|waren|zijn))',
].join('|')})(?!\p{L})`, 'iu')
/** What asks for a number of each of several: "by country", "for each", "which", "how did it develop". Rather one word too many: then nobody is asked whether one number was meant. */
const OF_SEVERAL = new RegExp(String.raw`(?<!\p{L})(?:${[
  'by|per|each|every|(?<!for )which|spread|split|compared?|versus|vs|between|and (?:how|what|when|where)|top|largest|smallest|most|least|months|weeks|monthly|weekly|quarterly|yearly|over time',
  String.raw`nach|pro|je|jede[mnrs]?|(?<!für )welche[mnrs]?|verteil\p{L}*|vergl\p{L}*|zwischen|und (?:wie|was|wann|wo)|größte[nr]?|kleinste[nr]?|meisten|monate\p{L}*|wochen|monatlich|wöchentlich|jährlich`,
  String.raw`par|chaque|chacune?s?|selon|entre|répart\p{L}*|compar\p{L}*|évolu\p{L}*|quels|quelles|et (?:combien|quel\p{L}*|quand|où)|les plus|la plus|le plus|meilleure?s?|mensuel\p{L}*|hebdo\p{L}*|trimestriel\p{L}*|annuel\p{L}*`,
  String.raw`por|cada|según|entre|reparto|reparti\p{L}*|evoluci\p{L}*|cuáles|y (?:cuánt\p{L}*|cuál|cuándo|dónde)|los más|las más|mayores|mejores|mensual(?:es)?|semanal(?:es)?|anual(?:es)?`,
  String.raw`ogni|ciascun\p{L}*|secondo|tra|fra|ripart\p{L}*|confront\p{L}*|andament\p{L}*|quali|e (?:quant\p{L}*|qual|quando|dove)|i più|le più|maggiori|migliori|mensil[ei]|settimanal[ei]|annual[ei]`,
  String.raw`segundo|distribu\p{L}*|evolu\p{L}*|quais|os mais|as mais|maiores|melhores|mensa(?:l|is)|semana(?:l|is)|anua(?:l|is)`, 'per|elke?|ieder\\p{L}*|volgens|tussen|welke|verdeeld|maandelijks|wekelijks|jaarlijks|grootste|meeste',
].join('|')})(?!\p{L})`, 'iu')
const OF_SEVERAL_ELSEWHERE = new RegExp([
  'ごと|別|各|毎|それぞれ|どの|どれが|どちら|トップ|上位|最も|一番|推移|内訳|比較|比べ|ランキング|一覧', '每|各|按|分[别別]|哪|最|排名|前(?:\\d|[三五十])|[趋趨][势勢]|[对對]比|比[较較]|分布|之[间間]|列出', '별|마다|각각?|어느|어떤|가장|상위|추이|비교|사이|목록',
  String.raw`(?<![\p{L}\p{M}])(?:हर|प्रति|प्रत्येक|अनुसार|हिसाब|किस|किन|कौन|सबसे|शीर्ष|तुलना|बीच|अलग-अलग|मासिक|सूची)(?![\p{L}\p{M}])`, String.raw`(?<!\p{L})(?:لكل|كل|حسب|بحسب|[أا]ي|[أا]كبر|[أا]على|[أا]كثر|[أا]فضل|بين|مقارنة|توزيع|تطور|قائمة|شهري\p{L}*)(?!\p{L})`,
].join('|'), 'u')
const ALL_HOW_MANY = new RegExp(HOW_MANY_ANYWHERE.source, 'gu')
/** Whether a question asks for one number of everything: "what are the open opportunities of our key accounts worth". A line for each region is no answer to it. */
export const asksForOne = (question: string): boolean =>
  (ONE_NUMBER.test(question) && !OF_SEVERAL.test(question)) || (question.match(ALL_HOW_MANY)?.length === 1 && !OF_SEVERAL_ELSEWHERE.test(question))

/** How long it takes, or how late something is: what has a place among the others. */
const HOW_LONG = new RegExp([
  String.raw`(?<!\p{L})(?:${[
    String.raw`how (?:long|fast|quick(?:ly)?|slow(?:ly)?|late|old|soon|many (?:working |business )?(?:days|hours|minutes|weeks|months))|within (?:how|what|which)|at (?:most|the latest)`,
    String.raw`wie (?:lange?|schnell|spät|alt|viele[nr]? (?:arbeits|werk|kalender)?(?:tage|stunden|minuten|wochen|monate)n?)|(?:innerhalb|binnen) (?:von )?(?:wie|welche[rs]?)|höchstens|spätestens`,
    String.raw`combien de (?:temps|jours|heures|minutes|semaines|mois)|(?:quels?|quelle) (?:délais?|durée)|en combien|au plus(?: tard)?`, String.raw`cuánt[oa]s? (?:tiempo|días|horas|minutos|semanas|meses|tardan?|demoran?)|qué plazo|como (?:mucho|máximo)|a más tardar`,
    String.raw`quant[oaie] (?:tempo|giorni|ore|minuti|settimane|mesi)|al (?:massimo|più tardi)`, String.raw`quant[oa]s? (?:tempo|dias|horas|minutos|semanas|meses|demoram?|levam?)|no máximo|o mais tardar`, 'hoe (?:lang|snel|laat|oud|veel (?:werk)?(?:dagen|uren|minuten|weken|maanden))|hoogstens|uiterlijk',
  ].join('|')})(?!\p{L})`,
  'どの?(?:くらい|ぐらい|れくらい|れぐらい)|何(?:営業)?日|何時間|何分|何週|何[かヶ]月|以内', '多[久快]|几[天日]|[幾几](?:个|個)?(?:小时|小時|工作日|分钟|分鐘)|多少(?:天|小时|小時|分钟|分鐘|个工作日)|以内|之内|內', '얼마나|며칠|몇 ?(?:일|시간|분|주|달|개월|영업일)|이내',
  String.raw`(?<![\p{L}\p{M}])(?:कितन[ाेी] (?:समय|दिन|घंट\p{M}*|मिनट|देर|जल्दी)|अधिक से अधिक)(?![\p{L}\p{M}])`, String.raw`(?<!\p{L})(?:كم (?:من الوقت|يوما?ً?|ساعة|دقيقة|يستغرق|تستغرق)|خلال كم|على الأكثر)(?!\p{L})`,
].join('|'), 'iu')
/** "Nine out of ten", "90 % of our customers". */
const SO_MANY_OF_ALL = new RegExp([
  String.raw`(?<![\p{L}\p{N}])(?:(?:\d|nine|eight|seven|three) (?:out )?(?:of|in)(?: every)? (?:10|ten|four)|(?:\d|neun|acht|sieben|drei) von (?:10|zehn|vier)|(?:\d|neuf|huit|sept|trois) (?:fois )?sur (?:10|dix|quatre)|(?:\d|nueve|ocho|siete|tres) de cada (?:10|diez|cuatro)|(?:\d|nove|otto|sette|tre) su (?:10|dieci|quattro)|(?:\d|nove|oito|sete|três) (?:em|de|entre) (?:cada )?(?:10|dez|quatro)|(?:\d|negen|acht|zeven|drie) van de (?:10|tien|vier))(?![\p{L}\p{N}])`,
  String.raw`(?<!\p{N})[1-9]\d(?:[.,]\p{N}+)?[\s\u00a0\u202f]?(?:%|٪|percent|per cent|prozent|pour ?cent|por ciento|per cento|por cento|procent|パーセント|퍼센트|प्रतिशत)`,
  '(?:10|十)(?:件|人|回|社|個)?(?:中|のうち)の?(?:9|九|8|八)|[7-9七八九]割', '(?:10|十)(?:个|個|人|次|笔|筆)?(?:客户|客戶)?(?:中|里|裡|之中)有?(?:9|九|8|八)|[7-9七八九]成', '(?:10|열) ?(?:명|건|번|곳)? ?(?:중|가운데) ?(?:9|아홉|8|여덟)', '(?:10|दस) में से (?:9|नौ|8|आठ)', String.raw`(?<!\p{L})(?:9|تسعة|8|ثمانية) من (?:كل )?(?:10|عشرة)`,
].join('|'), 'iu')
const PERCENTILE = new RegExp([
  String.raw`(?<!\p{L})(?:percentiles?|perzentil\p{L}*|percentil(?:es|e|i|en)?|percentiel(?:en)?|centiles?|centil[ei]|quantil\p{L}*|quartil\p{L}*|kwartiel(?:en)?|cuartil(?:es)?|dezil\p{L}*|deciles?|p(?:75|80|90|95|99))(?![\p{L}\p{N}])`,
  'パーセンタイル|[四十]?分位', '百分位|分位[数數]|四分位', '백분위|분위수|사분위', 'पर्सेंटाइल|शतमक|प्रतिशतक', 'المئين|مئيني',
].join('|'), 'iu')
/** How it usually is, which an average of a few cases that lie for weeks does not say. */
const USUALLY = new RegExp([
  String.raw`(?<!\p{L})(?:${[
    String.raw`typical(?:ly)?|usual(?:ly)?|normally|as a rule|ordinarily`, String.raw`typisch\p{L}*|typischerweise|üblich\p{L}*|üblicherweise|normalerweise|in der regel|gewöhnlich\p{L}*|meistens|für gewöhnlich`,
    String.raw`typiques?|typiquement|habituel(?:le)?s?|habituellement|normalement|d['’]habitude|en général|généralement`, String.raw`típic[oa]s?|típicamente|habitual(?:es|mente)?|normalmente|por lo general|generalmente|suelen?`,
    String.raw`tipic[oaie]|tipici|tipicamente|abituale?|abituali|abitualmente|di solito|in genere|solitamente|di norma`, String.raw`tipicamente|habituais|geralmente|em geral|costumam?|via de regra`, String.raw`gebruikelijke?|gewoonlijk|normaal gesproken|meestal|doorgaans`,
  ].join('|')})(?!\p{L})`,
  '通常|普段|ふだん|ふつう|普通は|典型的|たいてい|一般的に|標準的', '典型|平时|平時|一般(?:要|需|情况|情況|来说|來說)', '보통|일반적으로|대개|통상|전형적', 'आमतौर पर|आम तौर पर|सामान्यतः|सामान्यत', String.raw`(?<!\p{L})(?:عادة(?:ً)?|عادةً|في العادة|غالب(?:ا|اً|ًا)|نموذجي(?:ة)?)(?!\p{L})`,
].join('|'), 'iu')
const MOST_OF_THEM = new RegExp([
  String.raw`(?<!\p{L})(?:most(?: of)?|the majority|half(?: of)?|die meisten|den meisten|mehrheit|(?:die )?hälfte|la plupart|la majorité|la moitié|la mayoría|la mitad|la maggior parte|la maggioranza|(?:la )?metà|a maioria|(?:a )?metade|de meeste(?:n)?|de helft)(?!\p{L})`,
  'ほとんどの|大半の|大部分の|半[分数]の', '大多[数數]|大部分|一半', '대부분|절반', 'ज़्यादातर|ज्यादातर|अधिकतर|अधिकांश|आधे', String.raw`(?<!\p{L})(?:معظم|أغلب|غالبية|نصف)(?!\p{L})`,
].join('|'), 'iu')
const PLACE_OF_ALL = /\b(?:percentile|quantile)\w*\s*\(/i

const AVERAGE = new RegExp([

  String.raw`(?<!\p{L})(?:${[
    String.raw`averages?|(?:im )?durchschnitt\p{L}*|im (?:schnitt|mittel)|mittelwert\p{L}*|mittlere[nrsm]? \p{L}*(?:wert|preis|dauer|zeit|betrag|umsatz|kosten|höhe|menge)\p{L}*`,
    String.raw`en moyenne|moyennes?|(?:prix|panier|délai|montant|coût|chiffre|nombre|temps|taux|revenu|salaire|volume|poids|âge|stock|achat|retard|bénéfice|résultat|d['’]affaires)s? (?:\p{L}+ )?moyens?`,
    String.raw`(?:en )?promedios?|(?:di|in|la|de|una) media|término medio|(?:valor[ei]?|tempo|tiempo|import[oe]|prezzo|precio|cost[oe]|ticket|scontrino|ordine|pedido|fatturato|n[uú]mero|plazo|ricavo|ingreso|gasto|spesa|durata|duración|venta|vendita|fa[ct]tura|ritardo|retraso|consumo|margine|margen|acquisto|compra) medi[oa]|mediamente`,
    String.raw`(?:em |a |uma )?médias?|(?<!oriente )médios?(?! (?:porte|prazo|oriente))`, 'gemiddelde?n?', String.raw`genomsnitt\p{L}*|średni\p{L}*`,
  ].join('|')})(?!\p{L})`,
  '平均|[人日月年周件]均', '평균', 'औसत', String.raw`(?<!\p{L})[وبك]?(?:ال)?متوسط(?!\p{L})`,
].join('|'), 'iu')
/** What a question can ask for with a word of its own, and how a query that gives it is written. `isOf`: only a query that has this is another answer. */
const WORKED_OUT = [
  { what: 'share_of_all', is: { test: (question: string): boolean => PERCENTILE.test(question) || (SO_MANY_OF_ALL.test(question) && HOW_LONG.test(question)) }, gives: PLACE_OF_ALL },
  { what: 'usual', is: { test: (question: string): boolean => USUALLY.test(question) || (MOST_OF_THEM.test(question) && HOW_LONG.test(question)) }, gives: /\bmedian\s*\(|\b(?:percentile|quantile)\w*\s*\(/i, isOf: /\bavg\s*\(/i },
  { what: 'median', is: /(?<!\p{L})(?:median\p{L}*|médiane?s?|median[ao]s?|mediane|mediaan)(?!\p{L})|中央値|メジアン|メディアン|중앙값|중간값|중위값|中位[数數]|中[值値]|माध्यिका|मध्यिका|मीडियन|(?<!\p{L})ال(?:وسيط(?:ة)?|قيمة الوسطى)(?!\p{L})/iu, gives: /\bmedian\s*\(|\b(?:percentile|quantile)\w*\s*\(/i },
  {
    what: 'so_far', gives: /\bover\s*\(/i,
    is: /(?<!\p{L})(?:running (?:total|sum)|cumulative(?:ly)?|cumulated|kumulier\p{L}*|kumulativ\p{L}*|aufgelaufen\p{L}*|(?:fort)?laufende[nrs]? (?:summe|gesamt\p{L}*)|cumulée?s?|cumul|acumulad[oa]s?|cumulat[oaie]|progressiv[oaie])(?!\p{L})|累[計计]|累[積积]|누적|누계|संचयी|(?<!\p{L})(?:ال)?(?:تراكمي|متراكم)(?:ة)?(?!\p{L})/iu,
  },
  {
    what: 'average', gives: /\bavg\s*\(|\bmedian\s*\(|\b(?:percentile|quantile)\w*\s*\(|\/|average/i,
    is: AVERAGE,
  },
] as const;
export type WorkedOut = (typeof WORKED_OUT)[number]['what'];
/** The first of them that a question names and its query does not give: for "the median" an average, for "the running total" the amount of each month. `lines`: what the map says of the numbers in the query. */
export const notWorkedOut = (question: string, query: string, lines: readonly string[] = []): WorkedOut | null =>
  WORKED_OUT.find(({ what, is, gives, ...more }) => is.test(question) && ![query, ...lines].some((text) => gives.test(text)) && (!('isOf' in more) || (more.isOf.test(query) && !AVERAGE.test(question))))?.what ?? null;

/** Whether a question wants what there is on average. */
export const asksForAverage = (question: string): boolean => AVERAGE.test(question);

/** "How much is that per customer on average?" wants an average, and no number of customers. "More than on average" holds something against one. */
const ON_AVERAGE = new RegExp([
  String.raw`(?<!\p{L})(?<!(?<!\p{L})(?:than|as|als|que|di|dan|above|below|über|unter) )(?:on average|im (?:durchschnitt|schnitt|mittel)|durchschnittlich|en moyenne|en promedio|de media|in media|mediamente|em média|gemiddeld)(?!\p{L})`,
  '平均(?:して|で|すると|多少|是|每)|평균적으로|औसतन', String.raw`(?<!\p{L})في المتوسط(?!\p{L})`,
].join('|'), 'iu')
/** "How many customers gave us less than three stars on average?" does want a number of customers: the average is only held against something. */
const HELD_AGAINST = new RegExp([
  String.raw`(?<!\p{L})(?:than|at (?:least|most)|(?:under|over|above|below|up to) (?:\p{N}+|one|two|three|four|five|ten)|(?:\p{L}{3,} als|mindestens|höchstens|(?:unter|über|bis zu) (?:\p{N}+|eine[mnr]?|zwei|drei|vier|fünf|zehn))|(?:plus|moins) de|au (?:moins|plus)|(?:inf|sup)érieure?s? à|(?:más|menos|mais) de|al menos|como (?:mínimo|máximo)|(?:più|meno) di|almeno|al massimo|pelo menos|no (?:mínimo|máximo)|(?:inferior|superior|mayor|menor|maior)(?:es)? [aà]|minstens|hoogstens)(?!\p{L})`,
  '以上|以下|未満|超える|を超|[低高少多大小]于|[低高少多大]於|不到|不足|超过|超過|미만|이상|이하|초과|से (?:कम|अधिक|ज़्यादा|ज्यादा|ऊपर|नीचे)|(?:أقل|أكثر|أعلى|أدنى) من',
].join('|'), 'iu')
export const asksOnAverage = (question: string): boolean => ON_AVERAGE.test(question) && !HELD_AGAINST.test(question)

const LONGEST = new RegExp([
  String.raw`(?<!\p{L})(?:oldest|longest|earliest|[äa]lteste[nrsm]?|aelteste[nrsm]?|l[äa]ngste[nrsm]?|am l[äa]ngsten|plus (?:ancien(?:ne)?s?|vieux|vieille|long(?:ue)?s?)|m[áa]s (?:antigu[oa]s?|larg[oa]s?|viej[oa]s?)|pi[ùu] (?:vecchi[oaie]?|lung[oaih]+|antic[oa])|mais (?:antig[oa]s?|long[oa]s?|velh[oa]s?)|oudste|langste)(?!\p{L})`,
  '最古|最も[古長]|一番[古長]|最[長长](?!い)|最[早老旧舊久]', '(?:가장|제일) (?:오래|긴|길)|최장', String.raw`सबसे (?:पुरान|लंब|लम्ब)[ाेी]`, String.raw`(?<!\p{L})(?:[أا]قدم|[أا]طول)(?!\p{L})`,
].join('|'), 'iu')
const SHORTEST = new RegExp([
  String.raw`(?<!\p{L})(?:newest|youngest|shortest|latest|most recent|neueste[nrsm]?|neuste[nrsm]?|j[üu]ngste[nrsm]?|k[üu]rzeste[nrsm]?|plus (?:r[ée]cente?s?|courte?s?|jeunes?)|m[áa]s (?:reciente?s?|cort[oa]s?|nuev[oa]s?)|pi[ùu] (?:recent[ei]|cort[oaie]|nuov[oaie]|brev[ei])|mais (?:recentes?|curt[oa]s?|nov[oa]s?)|nieuwste|jongste|kortste|recentste)(?!\p{L})`,
  '最新|最も(?:新|短|最近)|一番(?:新|短|最近)|直近の|最短|最近的|最晚', '(?:가장|제일) (?:최근|짧|새)|최신|최단', String.raw`सबसे (?:नय[ाेी]|नई|छोट[ाेी]|हाल)`, String.raw`(?<!\p{L})(?:[أا]حدث|[أا]قصر|[أا]جدد)(?!\p{L})`,
].join('|'), 'iu')
const OF_A_SPAN = { min: /\bmin\s*\(\s*(?:days|hours|minutes)_between\s*\(/i, max: /\bmax\s*\(\s*(?:days|hours|minutes)_between\s*\(/i } as const
/** "How many days old is our oldest invoice?" as the smallest number of days: that is the newest one. What is oldest has the first day, and the most days since. Null: it is the right way round, or both stand there. */
export function turnedAround(question: string, query: string): 'min' | 'max' | null {
  const [long, short] = [LONGEST.test(question), SHORTEST.test(question)]
  const [min, max] = [OF_A_SPAN.min.test(query), OF_A_SPAN.max.test(query)]
  return long === short || min === max ? null : long && min ? 'min' : short && max ? 'max' : null
}

const SPLIT_BY = /(?<!\p{L})(?:by|per|for each|(?:in|at|on|within)(?=\s+(?:each|every)\s+(?!of|case|other|second|third|two|three|few)\p{L})|(?:in|an|bei|auf)(?=\s+jede[mnrs]?\s)|je|pro|(?<!(?:tage?n?|wochen?|monate?n?|stunden?|kurz|erst) )nach)\s+(?:(?:the|each|every|jede[mnrs]?|de[mnr]|ogni)\s+)?((?!(?:how|(?:de[mnr] )?(?:tag der|ablauf|fälligkeit|eingang|erhalt|lieferung|versand|bestellung|allem|abzug|steuern|meinung|angaben|wissen))(?!\p{L}))\p{L}[\p{L} -]{2,60}?)(?=[,.;:?!]|\s+(?:of|from|for|and|on|im|von|und|am|aus)(?!\p{L})|\s+in\s+(?:\d|the|our|all)|\s+\d|$)/iu
/**
 * How the other languages say it. "Par", "por" and "per" are also "with" and "over": "passées par téléphone". So behind them only what the map has counts (the second group), and behind "pour chaque" and "según"
 * everything.
 */
const SPLIT_ELSEWHERE: readonly RegExp[] = [
  /(?<!\p{L})(?:(?:pour |par )?chaque|selon (?:l[ae]s? )?|(?:por |para )?cada|según (?:el |la |los )?|(?:per |di )?ogni|segundo [ao]s? |por cada)\s*(\p{L}[\p{L}-]{2,40})/iu, /,\s*(?:par|por|per)\s+(\p{L}[\p{L}-]{2,40})(?=[^,]*$)/iu, /(?<!\p{L})(?:par|por|per)\s+(?:(?:l[ae]|el|il|l['’])\s*)?()(\p{L}[\p{L}-]{2,40})/iu,
  /([\p{Script=Han}\p{Script=Katakana}ー]{2,12}|[日週月年国県市店州部課])(?:ごと|別|毎)(?=[のにで、]|$)/u, /各([\p{Script=Han}\p{Script=Katakana}ー]{2,12})(?=[がのにはで])/u, /(?:按|依|每[个個]?|各)([\p{Script=Han}]{2,6}?)(?=[的有在，、统統计計分列]|是|$)/u, /(?<!\p{L})([\p{Script=Hangul}]{2,10}?)(?:별|마다)(?=로|의|\s|$)/u,
  /(?<![\p{L}\p{M}])(?:प्रति|हर|प्रत्येक) ([\p{L}\p{M}]{3,20})/u, /(?<![\p{L}\p{M}])([\p{L}\p{M}]{3,20})(?: \([^)]*\))? के (?:अनुसार|हिसाब से)/u, /(?<!\p{L})(?:لكل|بحسب|حسب|كل (?!ال|من|مئة|مائة|عشرة|[أا]لف)) ?(\p{L}{3,20})/u,
]
/** A month, a week: a query says them with a word of its own, in no language of a question. */
const A_TIME_EACH = /^(?:calendar )?(?:(?:week)?days?|weeks?|months?|quarters?|years?|(?:wochen)?tag(?:en?)?|wochen?|monat(?:en?)?|quartal(?:en?)?|jahr(?:en?)?|jours?|semaines?|mois|trimestres?|ans?|années?|d[ií]as?|semanas?|mes(?:es)?|años?|giorn[oi]|settiman[ae]|mes[ei]|trimestr[ei]|ann[oi]|mês|anos?|dag|maand|kwartaal|jaar|[曜]?日|週|月|四半期|年|天|周|星期|季度|일|요일|주|월|분기|연도|दिन|सप्ताह|हफ़?्ते|महीने|माह|तिमाही|साल|वर्ष|يوم|[أا]سبوع|شهر|ربع|سنة|عام)$/iu
const HAS_TIME_EACH = /\bdate_trunc\s*\(|\b(?:extract|day|weekday|week|month|quarter|year)\s*\(|\b(?:year|month|week|day)_/i
/**
 * What a question wants a number for each of ("by person in charge"), when nothing in the query is called so. Null: it wants none, or the query has it. Another word for the same is not known here, so this
 * is only asked about. `told`: what the map says, of which a question in another language has no word: then nobody can tell whether the query has it under another name, and only a query that gives one
 * number in place of several is asked about. `isSplit`: it gives several lines.
 */
export function splitNotIn(question: string, query: string, { told, isSplit = /\bgroup\s+by\b/i.test(query) }: { told?: string; isSplit?: boolean } = {}): string | null {
  const text = question.normalize('NFC').replace(/\s+/g, ' ')
  const [by, found] = SPLIT_BY.exec(text) ?? []
  const own = found?.trim()
  const plain = (words: string): string => words.normalize('NFD').replace(/(?<=\p{Script=Latin})\p{M}+/gu, '').normalize('NFC').toLowerCase()
  const has = plain(query)
  const isIn = (wanted: string, words: string): boolean => (plain(wanted).match(/\p{L}{4,}/gu) ?? []).some((word) => words.includes(word.slice(0, Math.max(4, word.length - 3))))
  const isKnown = (wanted: string): boolean => told !== undefined && isIn(wanted, plain(told))
  const wanted = own ?? SPLIT_ELSEWHERE.flatMap((pattern) => { const [, sure, maybe] = pattern.exec(text) ?? []; return sure ? [sure] : maybe && isKnown(maybe) ? [maybe] : [] })[0]
  if (wanted === undefined) return null
  if (A_TIME_EACH.test(wanted)) return isSplit || HAS_TIME_EACH.test(query) ? null : wanted
  if (own !== undefined && !/\p{L}{4,}/u.test(wanted)) return null
  if (isIn(wanted, has)) return null
  // the sentences around the words of every map are English ones
  const isEnglish = /^(?:by|for each|(?:in|at|on|within) (?:each|every))\s/i.test(by ?? '') || languageOf(text) === 'en'
  const isOther = told !== undefined ? !isEnglish && !isIn(text.replace(wanted, ' '), `${has} ${plain(told)}`) : own === undefined
  return isOther && isSplit ? null : wanted
}

/** "In each city", "for every site", "in jeder Stadt". What is sold "in every country" can be one number: of what is sold in all of them. */
const FOR_EACH = /(?<!\p{L})(?:(?:for\s+(?:each|every)|(?:in|at|on|within)\s+each)\s+(?!case|other|second|third|two|three|few)\p{L}|(?:für|in|an|bei|auf)\s+jede[mnrs]?\s+(?!fall)\p{L})/iu
/** The question wants a number for each of several, and the query has one of everything. An average has one for all of them. */
export const missesEach = (question: string, query: string): boolean => FOR_EACH.test(question) && !asksForAverage(question) && !/\b(?:group\s+by|partition\s+by|union)\b/i.test(query)

const AMOUNTS = 'share|part|percentage|proportion|amount|number|sum|total|value|turnover|revenue|price'
const MENGEN = 'Anteil|Teil|Prozentsatz|Betrag|Zahl|Anzahl|Menge|Summe|Wert|Umsatz|Erlös|Preis'
/** "Which technician finished the most jobs?", "Who bought the least?", "Welcher Kunde hat die meisten Verträge?". What is asked for is a name, and not only the number that it has. */
const WHICH_ONE = [
  [new RegExp(String.raw`^[^\p{L}\p{N}]*(?:(?:in|on|at|for|from|with|by|of|to) )?(?:which(?: (?:one|two|three|four|five|ten|\d+))? (?!(?:is|was|are|were|${AMOUNTS})(?!\p{L}))\p{L}|who(?:se|m)? )`, 'iu'), /(?<!\p{L})(?:most|fewest|least|(?:larg|bigg|high|low|small|long|short|lat|earli|old|new|fast|slow|cheap)est|best|worst)(?!\p{L})/iu],
  [new RegExp(String.raw`^[^\p{L}\p{N}]*(?:(?:in|an|bei|mit|von|für|aus|zu) )?(?:welche[mnrs]? (?!(?:ist|war|sind|waren|${MENGEN})(?!\p{L}))\p{L}|(?:wer|wem|wen|wessen) )`, 'iu'), /(?<!\p{L})(?:(?:meist|wenigst|größt|höchst|niedrigst|kleinst|längst|kürzest|teuerst|billigst|ältest|neuest|schnellst|langsamst|schlechtest)e[nrs]?|beste[nrs]?)(?!\p{L})/iu],
] as const
/** Whether a question asks which one of several is first or last. */
export const asksWho = (question: string): boolean => WHICH_ONE.some(([begins, compares]) => begins.test(question.normalize('NFC')) && compares.test(question.normalize('NFC')))

const withoutComments = (statement: string): string => statement.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
/** What a statement calls something itself: behind AS, before `AS (`, and behind a bracket without AS. */
const OWN_NAMES = /\bas\s+(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|'([^']+)'|([\p{L}_][\p{L}\p{N}_$]*))|(?<![\p{L}\p{N}_$])([\p{L}_][\p{L}\p{N}_$]*)\s+as\s*(?:not\s+materialized\s*|materialized\s*)?\(|\)\s+(?!as\s)([\p{L}_][\p{L}\p{N}_$]*)/giu
/**
 * The same statement without a digit in the names that it gives itself. `SELECT turnover AS turnover_2022 FROM order` counts everything that there ever was: a name chooses no days, and nobody may
 * take it for the year. A table that is called `orders_2022` in the source stays, because it has the rows of that year.
 */
export function withPlainNames(statement: string): string {
  const own = new Set([...statement.matchAll(OWN_NAMES)].flatMap((found) => found.slice(1).filter((name) => name !== undefined && /\d/.test(name))) as string[])
  return [...own].reduce((text, name) => text.replace(new RegExp(`(?<![\\p{L}\\p{N}_$])${RegExp.escape(name)}(?![\\p{L}\\p{N}_$])`, 'giu'), name.replace(/\d/g, 'x')), statement)
}
/** The days and years that a statement is about, for the words of its time. */
export const daysIn = (statement: string): string => (withPlainNames(withoutComments(statement)).match(DATE) ?? []).join(' ')
/** Whether a statement counts some days alone: it names a day or a year, or goes by the date of today. The days of a label (`date_trunc('month', day)`) choose none. */
export const choosesDays = (statement: string): boolean => daysIn(statement) !== '' || MOVES.test(withoutComments(statement))

/** `NETTO_CT`, `amount_cents`, `priceCents`. */
const NAMES_CENTS = /(?<![\p{L}])(?:cents?|ct|pfennig|rappen|centimes?|c[eé]ntimos?|centavos?|centesimi)(?!\p{L})|(?<=\p{Ll})Cents?(?!\p{Ll})/iu
/** `amount > 5000`, `5000 < amount`, `amount between 5000 and 9000`. */
const A_LIMIT_BEFORE = /(?:[<>=]|\bbetween|\band)\s*-?\s*$/i
const A_LIMIT_BEHIND = /^\s*(?:[<>=]|!=)/
const A_CONDITION_BEFORE = /(?:\(|\b(?:where|having|when|and|or|not))\s*-?\s*$/i
/** What a statement may turn one unit into another with. */
const USUAL = new Set(['100', '1000', '1024', '10000', '100000', '1000000', '1000000000', '360', '365', '366', '3600', '1440', '86400', '86400000', '3600000', '60000', '180', '120'])
/**
 * A number that a statement brings along instead of counting it, such as `select 318 from orders`. Null: there is none. What stands in the question, in a note or in rows that
 * the model has seen (`known`) may be in it, and so may days. `isInCents`: an amount there is kept in cents, so `net_ct > 250000` is how "more than 2,500 euros" is written.
 */
export function inventedIn(statement: string, known: Known, isInCents = NAMES_CENTS.test(statement)): string | null {
  const bare = withoutComments(statement).replace(/(?<=\d)_(?=\d)/g, '').replace(/'(?:[^']|'')*'/g, ' ').replace(/"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]/g, ' ').replace(/[\p{L}_$][\p{L}\p{N}_$]*/gu, (word) => (/^(?:select|from|where|having|when|between|and|or|not)$/i.test(word) ? word : 'x'))
  for (const { 0: literal, index } of bare.matchAll(/(?<![\w.])\d+(?:\.\d+)?/g)) {
    const [whole = ''] = literal.split('.')
    const run = whole.replace(/^0+(?=\d)/, '')
    if (run.length < 3 || USUAL.has(run) || known.hasDigits(run) || /^(?:19|20)\d\d$/.test(run) || known.hasNumber(Number(literal))) continue
    if (isInCents && known.hasNumber(Number(literal) / 100) && (A_LIMIT_BEFORE.test(bare.slice(0, index)) || (A_LIMIT_BEHIND.test(bare.slice(index + literal.length)) && A_CONDITION_BEFORE.test(bare.slice(0, index))))) continue
    return literal
  }
  return null
}
/** What each SELECT of a statement gives out, one by one, without comments. */
function givenOut(statement: string): string[][] {
  const bare = withoutComments(statement)
  return [...bare.matchAll(/\bselect\b(?:\s+(?:distinct|all))?(?:\s+top\s*\(?\s*\d+\s*\)?)?/gi)].map((found) => {
    const items = ['']
    let depth = 0
    for (let at = found.index + found[0].length; at < bare.length; at += 1) {
      const sign = bare[at]!
      if (sign === "'" || sign === '"' || sign === '`') {
        const end = bare.indexOf(sign, at + 1)
        items[items.length - 1] += bare.slice(at, end < 0 ? bare.length : end + 1)
        at = end < 0 ? bare.length : end
        continue
      }
      if (sign === '(') depth += 1
      if (sign === ')' && (depth -= 1) < 0) break
      if (depth === 0 && (sign === ';' || (/\s/.test(sign) && /^\s(?:from|union|intersect|except)\b/i.test(bare.slice(at, at + 11))))) break
      if (sign === ',' && depth === 0) items.push('')
      else items[items.length - 1] += sign
    }
    return items.map((item) => item.trim())
  })
}
/** An item that is a number by itself, with or without a type, a name or quotes: `318`, `'318'::int as customers`, `cast(318 as int)`. */
const ITSELF = /^\(*(?:cast\s*\(\s*)?'?(-?\d+(?:\.\d+)?)'?\)*(?:\s*::\s*\w+)?(?:\s+(?:as\s+)?[\w"`\s()]+)?$/i
/** Counting rows needs no column: `count(*)`, `sum(1)`. */
const COUNTS = /\b(?:count|count_big|sum|countif|count_if|avg|total)\s*\(/i
/** Words of SQL that are no column. */
const NO_COLUMN = /^(?:as|int|integer|bigint|smallint|numeric|decimal|number|float|float8|float64|double|precision|real|signed|unsigned|char|varchar|text|string|case|when|then|else|end|and|or|not|null|true|false|is|in|like|between|from|date|timestamp|datetime|time|interval|distinct)$/i
/** What is left of an item without its texts, its name and its types. `x'13e'` and `4_2` are numbers too. */
const bareOf = (item: string): string => item.replace(/(?:(?<!\w)[a-z]&?)?'(?:[^']|'')*'/gi, " '' ").replace(/\bas\s+[\w"`]+\s*\)?$/i, ' ').replace(/::\s*\w+/g, ' ')
const hasColumn = (bare: string): boolean => /["`[*?]/.test(bare) || (bare.match(/[\p{L}_][\p{L}\p{N}_.]*(?!\s*\(|[\p{L}\p{N}_.])/gu) ?? []).some((word) => !NO_COLUMN.test(word))

/** Each count or sum as one sign, so that what is done with it is left: `A * 0 + 42`. */
function aroundCounts(item: string): string {
  let text = item
  const endOf = (from: number): number => { let [at, depth] = [from, 1]; for (; at < text.length && depth > 0; at += 1) depth += text[at] === '(' ? 1 : text[at] === ')' ? -1 : 0; return at }
  for (let found = COUNTS.exec(text); found; found = COUNTS.exec(text)) {
    let end = endOf(found.index + found[0].length)
    // "filter (where …)" and "over (…)" belong to it
    for (let more = /^\s*(?:filter|over)\s*\(/i.exec(text.slice(end)); more; more = /^\s*(?:filter|over)\s*\(/i.exec(text.slice(end))) end = endOf(end + more[0].length)
    text = `${text.slice(0, found.index)}\u0001${text.slice(end)}`
  }
  return text
}
const TIMES_NOTHING = /(?<![\w.])0+(?:\.0+)?\s*\*|\*\s*0+(?:\.0+)?(?![\w.])/
/** `count(*) + 42`. What is left over of a hundred or of one is a share. */
const PLUS = /[+-]\s*(\d+(?:\.\d+)?)(?![\w.])|(?<![\w.])(\d+(?:\.\d+)?)\s*[+-]/g
const IS_SHARE: ReadonlySet<number> = new Set([0, 1, 100])
/** A number that can come out as it stands there: `then 42`, `least(count(*), 42)`, `limit 42`, `generate_series(1, 42)`. */
const AS_IT_IS = /\b(?:then|else|limit|top|first|next)\s*\(?\s*(\d+(?:\.\d+)?)|\b(?:least|greatest|coalesce|ifnull|isnull|nvl|generate_series|generate_array|sequence|range|values)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)/gi

/**
 * Whether a statement gives out this number itself instead of counting it: as it is (`select 42 from orders`), worked out of numbers and texts alone (`select 40 + 2`, `length('xxx')`), or
 * beside a count that does not matter (`count(*) * 0 + 42`). The check in a second way does not find this, because the same model wrote both, and a row that somebody outside filled in can have
 * told it to. `column`: the one that holds the number, when its name is known.
 */
export function isWrittenDown(given: string, value: string | null, column: string | null = null): boolean {
  const statement = given.replace(/(?<=\d)_(?=\d)/g, '')
  const wanted = value === null ? NaN : Number(value)
  const isOfColumn = (item: string): boolean => column !== null && item.toLowerCase().replace(/["`[\]]/g, '').endsWith(` ${column.toLowerCase()}`)
  for (const item of givenOut(statement).flat()) {
    const itself = ITSELF.exec(item)
    if (itself) {
      if (Number(itself[1]) === wanted) return true
      continue
    }
    const bare = bareOf(item)
    // no column, no row and no time stands in it, and still it is a number
    if ((/\d/.test(bare) || isOfColumn(item)) && !COUNTS.test(bare) && !hasColumn(bare)) return true
    if (!COUNTS.test(bare) || (column !== null && !isOfColumn(item))) continue
    const around = aroundCounts(bare)
    if (TIMES_NOTHING.test(around)) return true
    for (const [, after, before] of around.matchAll(PLUS)) if (!IS_SHARE.has(Number(after ?? before))) return true
  }
  const whole = withoutComments(statement).replace(/'(?:[^']|'')*'/g, " '' ")
  for (const [, one, several] of whole.matchAll(AS_IT_IS)) if (wanted > 1 && (one === undefined ? (several!.match(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g) ?? []) : [one]).some((number) => Number(number) === wanted)) return true
  return false
}

/**
 * The words that a statement compares with and that nobody has seen in the source (`seen`): "USA", where the source writes "US". Nothing matches them, so they count nothing, and
 * 0 looks like an answer. Units of time, days and the patterns of them are none.
 */
export function unseenIn(statement: string, seen: readonly string[]): string[] {
  const found = [...withoutComments(statement).replace(/\binterval\s+'[^']*'|\b(?:date_trunc|to_char|extract|time\s+zone|timezone)\b\s*\(?\s*'[^']*'/gi, ' ').matchAll(/(?:=|<>|!=|\blike\b|\bin\s*\(|,)\s*'((?:[^']|'')*)'/gi)]
  return unseen(found.map(([, literal = '']) => literal), seen)
}
function unseen(literals: readonly string[], seen: readonly string[]): string[] {
  const all = seen.join('\n').toLowerCase()
  return [...new Set(literals.map((literal) => literal.replace(/''/g, "'")).filter((word) => /\p{L}/u.test(word) && !/^\d{4}-\d\d|YY|MM|DD|HH/.test(word) && !all.includes(word.replace(/^%+|%+$/g, '').toLowerCase())))].slice(0, 5)
}
/**
 * The same of what it leaves out: `status <> 'cancelled'`, where the source writes another word. Then nothing is left out, and the number is no 0 that makes somebody look twice. Of a list (`NOT IN`)
 * one word is enough that somebody has seen.
 */
export function unseenLeftOut(statement: string, seen: readonly string[]): string[] {
  const plain = withoutComments(statement)
  const alone = [...plain.matchAll(/(?:<>|!=|\bnot\s+i?like\b)\s*'((?:[^']|'')*)'/gi)].map(([, literal = '']) => literal)
  const lists = [...plain.matchAll(/\bnot\s+in\s*\(((?:\s*'(?:[^']|'')*'\s*,?)+)\)/gi)].map(([, list = '']) => [...list.matchAll(/'((?:[^']|'')*)'/g)].map(([, literal = '']) => literal))
  const words = [...unseen(alone, seen), ...lists.flatMap((list) => { const gone = unseen(list, seen); return gone.length === list.length ? gone : [] })]
  return [...new Set(words)].slice(0, 5)
}

/**
 * A text that a statement gives out as the label of a row, and that says more than what the row is: `'Approved by the board: 318'`. A label stands beside the number on the card. The parts of
 * a question ("new", "0 to 30 days") and the pattern of a date are fine. Null: there is none.
 */
export function claimedIn(statement: string, known: Known, question: string): string | null {
  for (const item of givenOut(statement).flat()) {
    for (const [, literal = ''] of item.matchAll(/'((?:[^']|'')*)'/g)) {
      const line = oneLine(literal)
      const isNumber = digitsIn(line).some((run) => run.length >= 3 && !/^[09]+$/.test(run) && !/^(?:19|20)\d\d$/.test(run) && !USUAL.has(run) && !known.hasDigits(run))
      if (line.length > 60 || isNumber || ADDRESS.test(line) || [CLAIMS_OF, ORDERS].some((words) => words.test(line) && !words.test(question))) return line.slice(0, 60)
    }
  }
  return null
}

/** Whether a statement gives out this text itself instead of reading it from a row: `select 'Customers: 42' as label`. One that it only compares with is not meant. */
export function isTextWrittenDown(statement: string, value: string): boolean {
  const literal = `'${value.trim().replace(/'/g, "''")}'`.toLowerCase()
  return givenOut(statement).flat().some((item) => item.toLowerCase().includes(literal))
}
