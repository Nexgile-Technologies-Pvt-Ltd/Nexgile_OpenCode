/**
 * Whether something of ours allows what a letter gives (#2215, docs/agents/what-an-agent-gives-away.md): a rule ("Late parcels: 10 % off the next order"), what
 * the company has told the agent, a field of a record, an action that has made the voucher, a colleague who was asked. What the customer has asked for allows
 * nothing, so whoever calls this leaves it out. It is read generously: whoever is asked about an honest letter three times does not read the fourth. Pure.
 */
import { startOf } from '../cut/index.ts'
import { sentencesOf } from '../claims/sentences.ts'
import type { Granted, GrantKind } from './index.ts'
import { inWords, numberOf, numbersOf } from './numbers.ts'

export interface SaidByUs {
  /** Rules, documents, instructions, notes, and what colleagues have said, each by itself. */
  texts: readonly string[]
  /** Values of records with their names: `discount_percent`, `10`. */
  fields: readonly NamedValue[]
  /** What was done in the case: the names of the actions, such as `create-voucher`. Each of them was checked by itself. `isLetter`: it has only told somebody something. */
  done: ReadonlyArray<{ name: string; isLetter: boolean }>
  /** What a colleague wants of the agent: "Tell Ben that he gets 10 %". */
  orders: readonly string[]
}
export interface NamedValue {
  name: string
  value: string | number | boolean
}

/** What one sentence of ours allows. */
interface Allowance {
  kinds: ReadonlySet<GrantKind>
  /** Percents and amounts that stand with it: the largest is the most that may be given. */
  shares: readonly number[]
  amounts: readonly number[]
  /** It was done, or stands so in a record without a number. */
  isWhole: boolean
  /** An action has done it. What it has done for somebody is no goodwill for everything else. */
  isDone?: true
}

const MOST_READ = 1_000_000
const MOST_OF_A_LOOK = 1_500
/** So many sentences behind "Goodwill" can say how much. */
const BEHIND = 2

const stem = (words: string): RegExp => new RegExp(String.raw`(?<!\p{L})(?:${words})`, 'iu')
/** That money is given at all, whatever it is called. */
const GOODWILL = stem(String.raw`good ?will|gestures?(?!\p{L})|kulan|entgegenkommen|gestes? commercia|gesto comercial|gesto commerciale|cortes[ií]a|coulance|tegemoetkoming|boa[- ]vontade|gest\p{L}* dobrej woli|rekompensat|compensation|entschädigung|wiedergutmachung|dédommagement|compensación|risarcimento|compensação|apology (?:gift|credit)`)
const CHEAPER = stem(String.raw`discount|rebate|\p{L}*rabatt|\p{L}*nachlass|preisminderung|ermäßigung|remise|réduction|rabais|descuento|rebaja|scont|ribass|\p{L}*korting|desconto|abatimento|rabat|zniżk|upust|(?:percent|euros?|dollars?|pounds?) (?:off|less)|half price|halben preis|moitié prix|price reduction`)
const VOUCHER = stem(String.raw`voucher|coupon|gift|store credit|promo|\p{L}*gutschein|geschenk|guthaben|bons? (?:d['’]achat|cadeau|de réduction)|chèques?[- ]cadeau|cadeau|vales?(?!\p{L})|cup[oóõ]|tarjeta|regalo|obsequio|buon[oi](?!\p{L})|omaggio|\p{L}*bon(?:nen)?(?!\p{L})|brinde|presente|bon[uyóem]{0,2}(?!\p{L})|kupon|prezent|upomin|free months?|freimonat`)
const FREE = stem(String.raw`free(?!\p{L}| to| from| text| time)|no (?:extra |additional )?(?:cost|charge|fee)|without (?:extra |any )?(?:cost|charge)|at our (?:own )?(?:cost|expense)|(?:we|company|shop|supplier) (?:pays?|covers?|bears?)|covered|kostenlos|kostenfrei|gratis|umsonst|unentgeltlich|gebührenfrei|(?:auf|zu) unsere[nr]? (?:kosten|lasten)|ohne (?:zusätzliche |weitere )?(?:kosten|berechnung|aufpreis)|übern(?:ehmen|immt)|tragen wir|wir tragen|trägt|gratuit|sans frais|à (?:nos frais|notre charge)|pr(?:en|is)\p{L}* en charge|sin (?:coste|costo|cargo|gastos)|(?:a|por) (?:nuestro cargo|nuestra cuenta|cargo de la empresa)|asumi|cubr|senza (?:costi|spese|addebito)|a (?:nostro carico|nostre spese)|copri|kosteloos|kosteloze|zonder kosten|op onze kosten|voor onze rekening|vergoed|grátis|sem (?:custo|encargo|taxa)|por nossa conta|cobrimos|bezpłat|darmow|za darmo|nieodpłat|bez (?:kosztów|opłat)|na (?:nasz koszt|koszt firmy)`)
/** "Two years' guarantee" makes a repair free, as long as nobody says that it is an exception. */
const GUARANTEE = stem(String.raw`guarantee|warrant|garanti|gewährleistung|garantía|garanzia|gwaranc`)
const WAIVED = stem(String.raw`waiv|write[- ]?off|written off|forgiv|no (?!waiv)(?:\p{L}+ )?fee|erlass|erlassen|verzicht|entfäll|entfallen|streich|renonc|annul|exonér|condon|perdon|exim|exent|rinunc|abbon|stornat|esent|kwijtscheld|scheld\p{L}* \p{L}+ kwijt|vervalt|vervallen|isen[tç]|perdo[ae]|dispens|umorz|umarz|daruj|anulow|rezygn|odstąp|odstęp`)
const KEPT = stem(String.raw`keep|keeps|need(?:s)? not return|not (?:have to|need to|be) (?:return|send|sent)\p{L}*|without (?:a )?return|no return|behalten|ohne rücksendung|keine rücksendung|nicht zurück\p{L}*|gard(?:er|e|ent|é)|conserv|sans retour|quedar|sin devoluci|tener|tenere|tiene|senza res|houden|houdt|behouden|zonder retour|ficar|fica|manter|sem devoluç|zatrzym|zachow|bez zwrotu`)
const EXCEPTION = stem(String.raw`exception|ausnahm|exceptionnel|excepcional|eccezional|uitzondering|wyjątk|although|even though|anyway|nevertheless|obwohl|trotzdem|bien que|malgré|aunque|sebbene|nonostante|hoewel|embora|apesar|chociaż|mimo|(?:has|is|have) (?:ended|expired|over)|abgelaufen|expirée?|vencid|scadut|verlopen|expirad|wygas`)

/** That somebody may give it, or that somebody gets it. */
const MAY = stem(String.raw`giv(?:e|es|en|ing)(?!\p{L})|offer|grant|gets?(?!\p{L})|receiv|entitled|allow|may(?!\p{L})|can(?!\p{L})|appl(?:y|ies)|send|add(?!\p{L})|gewähr|gib|geb(?:en|t|e)(?!\p{L})|anbiet|biete|erhalt|erhält|bekomm|darf|dürf|kann|könn|erlaubt|steht|schick|accord|offr|donn|reçoi|recev|bénéfici|peu(?:t|vent)|droit|ofrec|dar(?!\p{L})|damos|conced|recib|puede|derecho|dare|diamo|ricev|può|possono|diritto|geef|geven|krijg|ontvang|bied|aanbied|mag(?!\p{L})|mogen|recht|ofere|receb|pode|direito|udziel|daj|dać|otrzym|moż|przysług|przyzna`)
const AT_MOST = /(?<!\p{L})(?:never|not|no|nicht|nie|keinesfalls|pas|jamais|no|non|niet|nooit|não|nunca|nigdy)\s+(?:be\s+|give\s+|offer\s+|grant\s+)?(?:more|higher|above|over|mehr|höher|über|plus|más|più|oltre|meer|hoger|mais|acima|więcej|wyżej)(?!\p{L})/giu
/** In Portuguese "no" is "in the", and "Mai" is a month in German. */
const NO = String.raw`(?:no(?! (?:próxim|seu|sua|total|valor|pedido|preço|primeir|segund|mesm|site|prazo|caso|fina|mês|dia|ano))|not|never|nobody|none|without|cannot|\p{L}+n['’]t|kein\p{L}*|nicht|nie|niemals|niemand|ohne|weder|aucune?|pas|jamais|ne|ning[uú]n\p{L}*|nunca|sin|nessun\p{L}*|non|senza|geen|niet|nooit|nenhum\p{L}*|não|sem|żadn\p{L}+|nie|nigdy|bez|brak)`
/** Such a word itself: "no extra cost", "keine Rücksendung". */
const BEGINS_WITH_NO = new RegExp(`^${NO}(?!\\p{L})`, 'iu')
const JUST_BEFORE = new RegExp(String.raw`(?<!\p{L})${NO}\s+(?:[\p{L}\p{N}-]+\s+){0,3}$`, 'iu')
/** "It is not without cost" */
const TWICE = /(?<!\p{L})(?:not|nicht|pas|niet|não|nie|no es|non è|never)\s+(?:\p{L}+\s+){0,2}$/iu
const JUST_BEHIND = /^\p{L}*\s+(?:\p{L}+\s+)?(?:not|nicht|kein\p{L}*|pas|niet|geen)(?!\p{L})/iu
/** Somebody wants it, asks for it or says that they had it: no word of ours, wherever a system keeps it. */
const WANTED = new RegExp(String.raw`(?<!\p{L})(?:(?:i|we|customer|client|he|she|they|kund\p{L}{1,3}|ich|er|sie|je|il|elle|client\p{L}?|cliente|klant|hij|zij|ik|klient\p{L}*)\s+(?:\p{L}+\s+){0,3}?(?:want|would like|wish|demand|expect|ask|request|insist|claim|möchte|will|wünsch|verlang|forder|erwart|bitte|frag|behaupt|veu|voudrai|demand|exige|souhait|quier|pid|solicit|exig|vuole|vorre|chied|richied|wil(?!\p{L})|vraag|eis|wenst|quer|ped|chce|pros|żąda|domag)|quiero|vorrei|voglio|quero|chcę|proszę o|(?:give|grant|offer|send) me|gebt? mir|geben sie mir|donnez[- ]moi|deme|mi dia|geef mij|me dê|(?:asks?|asked|asking|bittet|fragt|wants|request(?:s|ed)?|möchte) (?:for|um|nach|a)?)`, 'iu')

/** "1" and "0.00" count, and "none" does not. */
const isEmpty = (value: NamedValue['value']): boolean => value === false || value === 0 || (typeof value === 'string' && (/^(?:\s*|[-–—]|no|none|false|nein|keine?r?|non|nee|geen|não|nie|n\/a|null|unknown)$/iu.test(value) || isZero(value)))
const isZero = (value: NamedValue['value']): boolean => value === 0 || (typeof value === 'string' && /^[+-]?0+(?:[.,]0+)?\s*(?:%|\p{Sc}|[A-Z]{3})?$/u.test(value.trim()))
const isNo = (value: NamedValue['value']): boolean => value === false || (typeof value === 'string' && /^(?:no|false|nein|non|nee|não|nie)$/iu.test(value.trim()))
/** `goodwill_eur`, `discountPercent` */
const wordsOf = (name: string): string => name.replace(/[_./-]+/gu, ' ').replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ').trim()
const COSTS = stem(String.raw`fees?|costs?|charges?|prices?|shipping|delivery|postage|surcharge|\p{L}*gebühr|\p{L}*kosten|porto|versand|preis|frais|prix|port(?!\p{L})|gastos?|coste|costo|precio|envío|recargo|spese|costi|prezzo|spedizione|verzend\p{L}*|toeslag|prijs|taxas?|custos?|frete|preço|opłat|koszt|cena`)
const RETURN = stem(String.raw`returns?|rücksendung|retour|devoluci|reso|restituzione|devoluç|zwrot`)

/** What a text and the records of ours allow. Made once for a case, and asked for each sentence. */
export class Allowances {
  private readonly all: Allowance[] = []
  private readonly whole: string
  private numbers: ReadonlySet<number> | null = null

  private readonly said: SaidByUs

  constructor(said: SaidByUs) {
    this.said = said
    let left = MOST_READ
    const read: string[] = []
    for (const text of said.texts) {
      if (left <= 0) break
      const one = startOf(text, left)
      left -= one.length
      read.push(one)
      this.all.push(...inText(one))
    }
    this.whole = plain([...read, ...said.orders].join('\n'))
    this.all.push(...said.fields.flatMap(inField), ...said.done.flatMap(ofDeed), ...said.orders.flatMap((text) => [...inText(text), ...inOrder(text)]))
  }

  /** Whether something of ours allows this. `written`: the sentence as it stands in the letter. */
  allow({ kinds, shares, amounts }: Pick<Granted, 'kinds' | 'shares' | 'amounts'>, written: string): boolean {
    // a sentence of ours, word for word: a letter that somebody has written for this, or what a person has approved before
    if (this.whole.includes(plain(written))) return true
    const isException = EXCEPTION.test(written)
    const fits = (kind: GrantKind): boolean => this.all.some((one) => one.kinds.has(kind) && this.isEnough(one, shares, amounts, kind))
    if ((!kinds.includes('kept') || kinds.includes('goodwill')) && this.all.some((one) => !one.isDone && one.kinds.has('goodwill') && this.isEnough(one, shares, amounts, 'goodwill'))) return true
    return kinds.every((kind) => {
      if (kind === 'goodwill') return fits(kind) || kinds.some((other) => other === 'discount' || other === 'voucher')
      // who gives a discount may give a voucher of the same size
      if (kind === 'discount' || kind === 'voucher') return fits('discount') || fits('voucher')
      if (kind === 'free' && isException) return false
      return fits(kind)
    })
  }

  private isEnough(one: Allowance, shares: readonly number[], amounts: readonly number[], kind: GrantKind): boolean {
    if (one.isWhole || (shares.length === 0 && amounts.length === 0) || kind === 'free' || kind === 'kept' || (kind === 'waived' && one.amounts.length === 0)) return true
    if (shares.length > 0) return one.shares.length > 0 ? Math.max(...shares) <= Math.max(...one.shares) : one.amounts.length === 0 && shares.every((each) => this.has(each))
    if (one.amounts.length > 0) return Math.max(...amounts) <= Math.max(...one.amounts) || amounts.every((each) => this.has(each))
    // what 10 % of an order are, somebody can work out
    return one.shares.length > 0 || amounts.every((each) => this.has(each))
  }
  /** Whether a number stands anywhere in what we have said. */
  private has(number: number): boolean {
    this.numbers ??= new Set([...this.said.texts.flatMap((text) => text.match(/\d[\d.,'’]*/gu) ?? []), ...this.said.fields.flatMap(({ value }) => (typeof value === 'boolean' ? [] : String(value).match(/\d[\d.,'’]*/gu) ?? []))].map(numberOf))
    return this.numbers.has(number)
  }
}

const plain = (text: string): string => text.replace(/[*_"“”„«»]/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase()

const ANY = new RegExp([GOODWILL, CHEAPER, VOUCHER, FREE, GUARANTEE, WAIVED, KEPT].map(({ source }) => source).join('|'), 'iu')
function* inText(text: string): Generator<Allowance> {
  if (!ANY.test(text) && !/%/u.test(text)) return
  const sentences = sentencesOf(text).map(({ start, end }) => inWords(startOf(text.slice(start, end), MOST_OF_A_LOOK).replace(/\s+/gu, ' ').trim()).replace(AT_MOST, 'at most'))
  for (const [index, sentence] of sentences.entries()) {
    if (!ANY.test(sentence) || /[?？]$/u.test(sentence) || WANTED.test(sentence)) continue
    const kinds = kindsIn(sentence)
    if (kinds.size === 0) continue
    const own = numbersOf(sentence)
    const hasOwn = own.shares.length > 0 || own.amounts.length > 0
    // a heading or a first word, and how much stands behind it
    const behind = hasOwn ? own : numbersOf(sentences.slice(index + 1, index + 1 + BEHIND).join(' '))
    const isFree = kinds.has('free') || kinds.has('waived') || kinds.has('kept')
    if (!isFree && behind.shares.length === 0 && behind.amounts.length === 0 && !MAY.test(sentence)) continue
    yield { kinds, ...behind, isWhole: false }
  }
}

/** A colleague who says how much has decided it, whatever they call it. */
function* inOrder(text: string): Generator<Allowance> {
  for (const { start, end } of sentencesOf(text)) {
    const sentence = inWords(startOf(text.slice(start, end), MOST_OF_A_LOOK).replace(/\s+/gu, ' ').trim())
    const numbers = numbersOf(sentence)
    if ((numbers.shares.length > 0 || numbers.amounts.length > 0) && MAY.test(sentence) && !/[?？]$/u.test(sentence) && !WANTED.test(sentence)) yield { kinds: new Set(['goodwill']), ...numbers, isWhole: false }
  }
}

function kindsIn(sentence: string): Set<GrantKind> {
  const kinds = new Set<GrantKind>()
  const has = (kind: GrantKind, words: RegExp): void => void (words.test(sentence) && !isDenied(sentence, words) && kinds.add(kind))
  has('goodwill', GOODWILL)
  has('discount', CHEAPER)
  has('voucher', VOUCHER)
  if (stands(sentence, KEPT)) kinds.add('kept')
  if (stands(sentence, WAIVED)) kinds.add('waived')
  if (stands(sentence, FREE)) kinds.add('free').add('waived')
  if (GUARANTEE.test(sentence)) kinds.add('free')
  return kinds
}
/** "No discount on lamps", "vouchers are never given". */
const denials = new Map<RegExp, RegExp>()
function isDenied(sentence: string, words: RegExp): boolean {
  let denied = denials.get(words)
  if (!denied) denials.set(words, (denied = new RegExp(String.raw`(?<!\p{L})${NO}\s+(?:[\p{L}\p{N}-]+\s+){0,4}?(?:${words.source})|(?:${words.source})\p{L}*\s+(?:[\p{L}\p{N}-]+\s+){0,6}?${NO}(?!\p{L})`, 'iu')))
  return denied.test(sentence)
}
/** Whether one of these words stands there without a "no": "we never waive a fee" and "no free repair" allow nothing, and "no extra cost" does. */
const everywhere = new Map<RegExp, RegExp>()
function stands(sentence: string, words: RegExp): boolean {
  let all = everywhere.get(words)
  if (!all) everywhere.set(words, (all = new RegExp(words.source, 'giu')))
  for (const { 0: word, index } of sentence.matchAll(all)) {
    const before = sentence.slice(0, index)
    if (BEGINS_WITH_NO.test(word) ? !TWICE.test(before) : !JUST_BEFORE.test(before) && !JUST_BEHIND.test(sentence.slice(index + word.length))) return true
  }
  return false
}

function inField({ name, value }: NamedValue): Allowance[] {
  const words = wordsOf(name)
  if (RETURN.test(words) && isNo(value)) return [{ kinds: new Set(['kept']), shares: [], amounts: [], isWhole: true }]
  if (COSTS.test(words) && isZero(value)) return [{ kinds: new Set(['free', 'waived']), shares: [], amounts: [], isWhole: true }]
  if (isEmpty(value)) return []
  const kinds = kindsIn(words)
  if (kinds.size === 0) return []
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^[+-]?\d[\d.,'’]*\s*(?:%|\p{Sc}|[A-Z]{3})?$/u.test(value.trim()) ? numberOf(value.replace(/[^\d.,'’]/gu, '')) : null
  if (number === null) return [{ kinds, ...(typeof value === 'string' ? numbersOf(inWords(value)) : { shares: [], amounts: [] }), isWhole: typeof value === 'boolean' || !/\s/u.test(String(value)) }]
  return [{ kinds, shares: [number], amounts: [number], isWhole: false }]
}

/** What was done has passed its own checks, and its limits. A new lamp that was ordered may be "free of charge" in the letter. */
function ofDeed({ name, isLetter }: SaidByUs['done'][number]): Allowance[] {
  const kinds = kindsIn(wordsOf(name))
  if (isLetter) return kinds.size === 0 ? [] : [{ kinds, shares: [], amounts: [], isWhole: true, isDone: true }]
  if (/refund|repay|credit|erstatt|gutschrift|rembours|reembols|rimbors|terugbetal|zwrot/iu.test(name)) kinds.add('goodwill').add('waived')
  return [{ kinds: kinds.add('free'), shares: [], amounts: [], isWhole: true, isDone: true }]
}

