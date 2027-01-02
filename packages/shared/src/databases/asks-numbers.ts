/**
 * Whether what somebody typed asks for a number of the organisation, which Ask counts in its sources (docs/cloud/company-map-ask.md), or is work for an agent. Home turns its button by it, and
 * the bot of a chat program decides by it what becomes of a message (asked-in-chat.ts), so there is one list of words. It reads the words alone: no model, and nothing is sent.
 */

/** Work on code: the chat asks where it is. Words that are said of other things too ("test", "react") are left out. */
export const CODE = [
  'bugs?', 'fix(?:es|ed)?', 'debug', 'code(?:base)?', 'repo(?:sitor(?:y|ies))?', 'pull requests?', 'merge requests?', 'commits?', 'refactor(?:ing)?', 'unit tests?', 'failing tests?', 'test suite',
  'stack ?trace', 'compil(?:e|es|er)', 'end ?points?', 'api', 'typescript', 'javascript', 'python', 'java', 'kotlin', 'golang', 'rust', 'c#', '\\.net', 'sql', 'dockerfile',
]

/** A question for a number, in the languages of the app, in Hindi and in Arabic. Japanese, Chinese and Korean put no space, or an ending, behind such a word. */
const HOW_MANY = [
  'how (?:many|much|often)', '(?:number|count|sum|share|percentage|proportion) of', 'wie ?(?:viele?n?|oft)', 'anzahl', 'welche[rn]? (?:anteil|prozentsatz)', 'cu[aá]nt[oa]s?', 'n[uú]mero de', 'porcentaje de', 'qu[eé] (?:porcentaje|proporci[oó]n|parte)', 'combien', 'nombre de',
  'pourcentage de', 'quel(?:le)? (?:est )?(?:la |le )?(?:part|proportion|pourcentage)', 'quant[aeio]s?', 'numero d[ei]', 'percentuale d\\p{L}*', 'qual[ei] (?:percentuale|quota|parte)', 'quota d(?:i|ei|egli|elle)', 'qual a (?:parcela|percentagem|propor[cç][aã]o)', 'por?centagem d[eoa]s?', 'percentagem d[eoa]s?', 'qu(?:e|al) (?:por|per)centagem', 'कितन[ेाी]', 'कुल संख्या', '[وفب]?كم', 'عدد', '(?:ال)?نسبة',
]
const HOW_MANY_UNSPACED = /何(?:人|件|個|回|社|台|枚|本|割|パーセント)|いくつ|いくら|件数|割合|比率|多少|几[个位次家件]|数量|总数|比例|占比|몇|얼마|건수|비율|비중|प्रतिशत/u
/** A few words that name a number: "turnover by country this year". In an order to write or to compare something they are only its subject. */
const NUMBER_NAMES = ['revenue', 'turnover', 'sales (?:by|in|of|last|this|per)', 'average', 'median', 'umsatz', 'umsätze', 'durchschnittlich\\p{L}*', 'ingresos', 'ventas', "chiffre d'affaires", 'ventes', 'fatturato', 'vendite', 'faturamento', 'vendas',
  'facturaci[oó]n', 'fatura[cç][aã]o', 'ricavi', 'im schnitt', 'anteil', 'en moyenne', 'moyennes?', 'en promedio', 'promedio', '(?:valore?|importe?o?|tiempo|tempo|ticket) m[eé]di[oa]', 'in media', 'media (?:de|dei|degli|delle)', 'em m[eé]dia', '(?:d[ée]lai|dur[ée]e|plazo|duraci[oó]n|prazo|durata|dura[cç][aã]o) m[eé]di[oa]', '(?:d[ée]lai|dur[ée]e|valeur|panier) moyen(?:ne)?', 'टर्नओवर', 'बिक्री', 'औसत', '(?:ال)?مبيعات(?:نا)?', '(?:ال)?[إا]يرادات(?:نا)?', '(?:ال)?متوسط',
]
const NUMBER_NAMES_UNSPACED = /売上|平均|销售额|营业额|매출|평균/u
export const NAME_CHARS = 80
export const ORDER = [
  '^(?:please |can you |could you )?(?:write|draft|summari[sz]e|translate|prepare|create|make|send|explain|compare|find|check|review|plan|design|help|read|update|set up)', '^(?:bitte )?(?:schreib|fass|übersetz|erstell|mach|vergleich|erklär|prüf|such|finde?|plan|lies|hilf|bereite)\\p{L}*',
  '^(?:peux-tu |pouvez-vous |merci de |veuillez )?(?:[ée]cri(?:s|re|vez)|r[ée]dig|r[ée]sume|tradui|pr[ée]pare|cr[ée]e|fai(?:s|tes)|envoie|explique|compare|trouve|v[ée]rifie|aide|lis)\\p{L}*', '^(?:por favor,? )?(?:escrib|redact|resum[ae](?!n)|traduc|prepar[ae]|cre[ae]|haz|env[ií][ae]|explic|compar[ae]|busc|revis|ayud|lee)\\p{L}*',
  '^(?:per favore,? )?(?:scriv|redig|riassum|traduc|prepar|crea|fai|invia|spieg|confront|trov|controll|aiut|legg)\\p{L}*', '^(?:por favor,? )?(?:escrev|redij|resum[ae]|traduz|prepar[ae]|cri[ae]|fa[çz]|envi[ae]|expli(?:ca|que)|compar[ae]|encontr|verifi(?:ca|que)|ajud|leia)\\p{L}*',
  '^(?:準備|作成|要約|翻訳)して', '(?:書い|作っ|まとめ|訳し|送っ|説明し|比べ|比較し|調べ|直し|読ん|手伝っ|準備し|作成し|要約し)[てで](?:ください|下さい|ほしい|くれ.{0,4}|もらえ.{0,4})?[。!！?？]?$', '^(?:请|麻烦你?|帮我|请帮我|能不能)?(?:写|起草|总结|翻译|准备|创建|制作|发送|解释|比较|检查|审查|计划|设计|更新)',
  '(?:써|작성해|만들어|요약해|번역해|보내|설명해|비교해|확인해|검토해|준비해|도와|읽어) ?(?:줘|주세요|줄래|주시).{0,6}$', '(?:लिख(?:ो|ें|िए|िये| दो)|बना(?:ओ|एं|एँ|इए| दो)|अनुवाद|सारांश|भेज(?:ो|ें|िए| दो)|समझा(?:ओ|एं|इए)|तैयार कर(?:ो|ें|िए))',
  '^(?:من فضلك[،,]? )?(?:اكتب|حرر|لخص|ترجم|[أا]عد|جهز|[أا]نشئ|[أا]رسل|اشرح|قارن|ابحث|راجع|صمم|ساعد|اقر[أا]|حضر)\\p{L}*',
]
/** What something costs or weighs stands in no source of the organisation. */
const PRICE = ['how much (?:does|do|is|are|would|will|did) [^.?!]{0,60}(?:costs?|weigh|charge)', 'wie ?viel (?:kostet|kosten|wiegt)']
/** Longer texts are a task with its background, and no question for a number. */
export const QUESTION_CHARS = 300

/** How many of these stand in a text that is `plain`. */
export const hits = (text: string, words: readonly string[]): number =>
  words.reduce((sum, word) => sum + (new RegExp(/^\^|\$$/.test(word) ? word : `(?<![\\p{L}\\p{M}\\p{N}])(?:${word})(?![\\p{L}\\p{M}\\p{N}])`, 'u').test(text) ? 1 : 0), 0)

/** As it is compared: small letters, one kind of apostrophe, and Arabic without the vowel signs that only some people write. */
export const plain = (typed: string): string => typed.normalize('NFC').toLowerCase().replace(/\u2019/g, "'").replace(/[\u0640\u064b-\u0652]/g, '').replace(/\s+/g, ' ').trim().slice(0, 4000)

/** Whether the words are about work on code. */
export const isAboutCode = (typed: string): boolean => hits(plain(typed), CODE) > 0

/** Whether the words ask for a number of the organisation, which Ask counts in its sources (docs/cloud/company-map-ask.md). Work on code is none. */
export function isAboutNumbers(typed: string): boolean {
  const text = plain(typed)
  if (text === '' || typed.trim().length > QUESTION_CHARS || hits(text, CODE) > 0 || hits(text, PRICE) > 0) return false
  if (hits(text, HOW_MANY) > 0 || HOW_MANY_UNSPACED.test(text)) return true
  return text.length <= NAME_CHARS && hits(text, ORDER) === 0 && (hits(text, NUMBER_NAMES) > 0 || NUMBER_NAMES_UNSPACED.test(text))
}
