/**
 * On which day something came in (docs/agents/came-in.md). A cancellation counts from the day on which it was in the mailbox of the company, and not from the
 * one on which somebody had time for it. Here a program finds where a field or a sentence says such a day, and where a text says that it was too late.
 */
import { countedDaysIn } from '../claims/counted-days.ts'
import { type Fact, factsIn } from '../claims/facts.ts'
import { sentencesOf, type Stretch } from '../claims/sentences.ts'
import { dayAt } from '../documents/age.ts'

/** The words of a name, without the signs of other languages: "receivedOn", "Eingangsdatum" and "reçu_le". */
const wordsOf = (name: string): string[] =>
  name.replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ł', 'l').replaceAll('Ł', 'l').replaceAll('ß', 'ss').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '')
const any = (words: string): RegExp => new RegExp(`^(?:${words})$`, 'u')

// --- Fields ---------------------------------------------------------------------------------------------------------------------------------

const RECEIVED = any([
  'received|incoming|inbound', 'eingang|eingangs|eingangsdatum|eingangstag|eingegangen|posteingang|posteingangsdatum|zugang|zugangs|zugangsdatum|zugegangen|erhalten', 'recue?s?|reception', 'recibid[oa]|recepcion|recibo',
  'ricevut[oa]|ricezione|pervenut[oa]', 'ontvangen|ontvangst|ontvangstdatum', 'recebid[oa]|recebimento|rececao|recepcao', 'otrzyman[oaey]|otrzymania|wplyniecia|wplywu|wplynel[oa]',
].join('|'))
/** "Date of receipt" is such a day, and a `receipt_date` can be the day of a sales slip. */
const OF_RECEIPT = /(?:^| )(?:date|day|time|moment) of (?:receipt|arrival)(?: |$)|(?:^| )came in(?: |$)/u
/** These come on a day of their own: goods and money. */
const GOODS = [
  'goods?|items?|parcels?|packages?|shipments?|deliver(?:y|ies|ed)|stock|warehouse|payments?|returns?|returned|device', 'waren?|wareneingang|paket|pakete|sendung|lieferung|lager|zahlung|zahlungs|zahlungseingang|geldeingang|retoure|geraet',
  'marchandises?|colis|paiement|livraison', 'mercancias?|paquete|pago|entrega', 'merc[ei]|pacco|pagamento|consegna', 'goederen|pakket|betaling|levering', 'mercadorias?|encomenda', 'towar\\p{L}*|paczk\\p{L}*|platnosc\\p{L}*|dostaw\\p{L}*',
].join('|')
const OF_GOODS = any(GOODS)
/** So does an answer of somebody. And what is only expected has not come yet. */
const SOMETHING_ELSE = any([
  GOODS, 'paid|money|funds|refunds?|amount|deposit|product|answers?|repl(?:y|ies)|response|approval|expected|planned|due|latest|until|next|last|by', 'geld|betrag|antwort|erwartet|geplant|spaetestens|bis', 'reponse|prevue?', 'respuesta|previst[oa]', 'risposta',
  'antwoord|verwacht', 'resposta',
].join('|'))

/** Whether a name speaks of something that is received, whatever it is. */
function saysReceived(name: string): boolean {
  const words = wordsOf(name)
  return words.some((word) => RECEIVED.test(word)) || OF_RECEIPT.test(words.join(' '))
}
/** Whether a name speaks of goods or of a payment, which come on a day of their own: "Book a parcel that came back". */
export const isOfGoods = (name: string): boolean => wordsOf(name).some((word) => OF_GOODS.test(word))

/**
 * Whether a field for a day, by its name or by its title, holds the day on which something came in: `received_on`, "Eingangsdatum", "Date of receipt".
 * `around`: what stands around it, such as `return` in `{ return: { received_on } }`, which is a parcel.
 */
export const isDayOfReceipt = (name: string, around = ''): boolean => saysReceived(name) && !wordsOf(`${name} ${around}`).some((word) => SOMETHING_ELSE.test(word))

/** A day as somebody has written it in a field: "30.11.2026". Null: it is none, or it can be two. */
export function dayWritten(value: string, today: string): string | null {
  const dates = value.length > 40 ? [] : factsIn(value, { hasNames: false }).filter(({ kind }) => kind === 'date')
  return dates.length === 1 ? dayOf(dates[0]!, today) : null
}

// --- Sentences ------------------------------------------------------------------------------------------------------------------------------

const whole = (text: string): string => `(?<![\\p{L}\\p{N}])(?:${text})(?![\\p{L}\\p{N}])`
/** What people send to a company, and what it has to keep the day of. Goods and money are none of it, and neither is an order out of a shop. */
const LETTERS = new RegExp(whole([
  String.raw`cancell?ations?|terminations?|notices?|letters?|e-?mails?|messages?|requests?|applications?|objections?|appeals?|complaints?|claims?|reports?|enquir(?:y|ies)|inquir(?:y|ies)|withdrawals?|revocations?|forms?|invoices?|documents?|papers`,
  String.raw`\p{L}*(?:kündigung(?:en|s)?|widerruf(?:s|e)?|widerspr(?:uch|üche|uchs)|schreiben|brief(?:e|s)?|mails?|nachricht(?:en)?|anfragen?|antr(?:ag|äge|ags)|bewerbung(?:en)?|beschwerden?|reklamation(?:en)?|meldung(?:en)?|rechnung(?:en)?|formulare?|unterlagen|einspr(?:uch|üche)|mängelanzeige|rücktritt|anliegen)`,
  String.raw`résiliations?|lettres?|courriers?|courriels?|demandes?|candidatures?|réclamations?|déclarations?|factures?|rétractations?|formulaires?|recours|opposition|plaintes?`,
  String.raw`cancelaci(?:ón|ones)|rescisión|baja|cartas?|correos?|mensajes?|solicitud(?:es)?|reclamaci(?:ón|ones)|quejas?|facturas?|desistimiento|formularios?|documentos?|recursos?|avisos?|consultas?`,
  String.raw`disdett[ae]|recesso|letter[ae]|messaggi?o?|richiest[ae]|domand[ae]|reclam[oi]|segnalazion[ei]|fattur[ae]|modul[oi]|documenti|ricors[oi]|opposizione|comunicazion[ei]`,
  String.raw`opzegging(?:en)?|annulering(?:en)?|brief|brieven|bericht(?:en)?|verzoek(?:en)?|aanvra(?:ag|gen)|sollicitaties?|bezwaar|klacht(?:en)?|melding(?:en)?|factu(?:ur|ren)|formulier(?:en)?|documenten|herroeping`,
  String.raw`cancelamentos?|rescisão|mensage(?:m|ns)|pedidos?|reclamaç(?:ão|ões)|queixas?|faturas?|formulários?|participaç(?:ão|ões)|comunicaç(?:ão|ões)|denúncias?`,
  String.raw`wypowiedzeni[ea]|rezygnacj[aęi]|listy?|pism[oa]|wiadomoś(?:ć|ci)|wnios(?:ek|ki)|podani[ea]|sprzeciw|reklamacj[aęie]|skarg[aęi]|zgłoszeni[ea]|faktur[aęy]|formularz|dokumenty|odstąpieni[ea]|odwołani[ea]`,
].join('|')), 'iu')
/** That it is with us. */
const CAME = new RegExp(whole([
  String.raw`received|reached us|(?:came|got) (?:in|to us)|arrived|has been with us`,
  String.raw`erhalten|erhielten|erreichte[n]?|erreicht|eingegangen(?:e[nrs]?)?|eingetroffen|angekommen|zugegangen|bekommen|empfangen|(?:ging(?:en)?|traf(?:en)?|kam(?:en)?)(?=[^!?\n]{0,160}\s(?:ein|an|bei uns)(?!\p{L}))`,
  String.raw`reçue?s?|parvenue?s?|arrivée?s?|reçûmes`, String.raw`recibid[oa]s?|recibimos|llegó|llegaron|llegado`, String.raw`ricevut[oaie]|ricevemmo|pervenut[oaie]|arrivat[oaie]|giunt[oaie]`,
  String.raw`ontvangen|ontvingen|ontving|binnengekomen|aangekomen|bereikt(?:e|en)?`, String.raw`recebemos|recebid[oa]s?|chegou|chegaram|deu entrada`, String.raw`otrzymaliśmy|otrzyman[oaey]|dostaliśmy|wpłynęł[aoy]|wpłynął|dotarł[aoy]?`,
].join('|')), 'iu')
/** "Received on: 2 December", above a text or in a list. */
const LABEL = /(?:^|\n)[^\S\n]*(?:[-*•][^\S\n]*)?[*_]{0,2}(?:received(?: on| at)?|(?:date|day) (?:of receipt|received)|eingang(?:sdatum|en am)?|eingegangen am|(?:tag des eingangs)|reçue? le|date de réception|recibid[oa] el|fecha de recepción|ricevut[oa] il|data di ricezione|ontvangen op|datum van ontvangst|ontvangstdatum|recebid[oa] em|data de rece[pb](?:ção|imento)|data wpływu|data otrzymania|wpłynęło)[*_]{0,2}\s?:[*_]{0,2}\s*$/iu
/** What stands right before the day: "on 2 December", "am 2.12.", "le 2 décembre". "Your letter of 2 December" is the day that stands in the letter, and "by 2 December" a day until when. */
const ON = /(?:^|[\s(,])(?:on|am|le|el|il|lo|op|em|no dia|a|w dniu|dnia)\s+(?:(?:the|den|dem|dia|día|giorno)\s+)?(?:\p{L}{2,12}(?:-feira)?,?\s+)?(?:(?:the|den|dem)\s+)?$/iu
const OF_A_LETTER = /(?:^|\s)(?:of|dated|from|vom|von|du|de|del|della|dello|dell['’]|van|do|da|z(?:\s+dnia)?)\s+(?:(?:the|dem|den|dia|día|giorno)\s+)?$/iu
const IS_UNTIL = /(?:^|\s)(?:by|until|till|before|no later than|bis(?: zum| spätestens)?|spätestens(?: am| zum)?|vor dem|avant le|jusqu['’]au|d['’]ici(?: le| au)?|antes del?|hasta el|entro(?: il)?|prima del|fino al|v[óo][óo]r|uiterlijk(?: op)?|até(?: ao?| dia)?|antes de|do|przed|najpóźniej(?: do)?|since|seit(?: dem)?|depuis(?: le)?|from|ab(?: dem)?)\s+(?:\p{L}{2,12},?\s+)?$/iu
/** Nothing has come: "if we had received it on 30 November", "we have not received your letter". */
const NOT_SO = new RegExp(whole(String.raw`if|unless|would|should|must|not|never|no|wenn|falls|sofern|wäre|hätte[n]?|müsste|muss|nicht|kein(?:e[nmrs]?)?|nie|si|aurai(?:t|ent)|doit|pas|aucune?|jamais|debe|hubiera|nunca|ningun[oa]|se|avrebbe|deve|non|nessun[oa]?|mai|als|indien|zou|moet|niet|geen|nooit|tivesse|não|nunca|nenhuma?|jeśli|gdyby|musi|nie|nigdy`), 'iu')
const OF_WEEKDAY = /\p{L}{4,15}(?:-feira)?,\s+(?:(?:the|den|dem|le|el|il)\s+)?$/u
const CLAUSE_END = /[;:,\n()]|\s(?:and|but|so|und|aber|sondern|et|mais|y|pero|e|ma|en|maar|mas|i|ale)\s/giu

export interface SaidToHaveCome extends Stretch {
  /** As it stands in the text. */
  written: string
  /** As 2026-12-02. */
  day: string
}

function dayOf({ readings, year }: Fact, today: string): string | null {
  const days = readings.flatMap((reading) => {
    if (!/^\d{2}-\d{2}$/u.test(reading)) return []
    const own = year ?? (`${today.slice(0, 4)}-${reading}` <= today ? today.slice(0, 4) : String(Number(today.slice(0, 4)) - 1))
    return dayAt(`${own}-${reading}`) ?? []
  })
  // "02/12/2026" can be two days, and what came in did not come tomorrow. Where both are over, nobody knows which one it says
  const over = days.filter((day) => day <= today)
  return new Set(over.length > 0 ? over : days).size === 1 ? (over[0] ?? days[0]!) : null
}

/** Where a text says on which day something came in: "We received your cancellation on 2 December", "Ihre Kündigung ist heute bei uns eingegangen". `today`: the day on which it is written. */
export function saidToHaveCome(text: string, today: string): SaidToHaveCome[] {
  if (!CAME.test(text) && !/:/u.test(text)) return []
  const counted = countedDaysIn(text).flatMap(({ start, end, days, moves }) => (moves.says === 'day' && moves.shift <= 0 ? [{ start, end, day: days(today)[0]!, isWord: true }] : []))
  const dated = factsIn(text, { hasNames: false }).flatMap((fact) => {
    const day = fact.kind === 'date' ? dayOf(fact, today) : null
    return day === null ? [] : [{ start: fact.start, end: fact.end, day, isWord: false }]
  })
  const sentences = sentencesOf(text)
  const found = [...dated, ...counted.filter((one) => !dated.some(({ start, end }) => start < one.end && one.start < end))].flatMap(({ start, end, day, isWord }): SaidToHaveCome[] => {
    const line = text.slice(0, start)
    if (!isWord && LABEL.test(line.slice(-80))) return [{ start, end, written: text.slice(line.lastIndexOf('\n') + 1, end).trim(), day }]
    const sentence = sentences.find((one) => one.start <= start && end <= one.end)
    if (!sentence) return []
    const said = text.slice(sentence.start, sentence.end)
    const before = text.slice(sentence.start, start)
    if (!LETTERS.test(said) || (!isWord && (IS_UNTIL.test(before) || OF_A_LETTER.test(before) || !isOnDay(before, said)))) return []
    // the comma in "on Wednesday, 2 December" ends nothing
    const from = [...before.replace(OF_WEEKDAY, (one) => one.replace(',', ' ')).matchAll(CLAUSE_END)].at(-1)
    const behind = text.slice(end, sentence.end)
    const to = [...behind.matchAll(CLAUSE_END)].find(({ index }) => index > 0)
    const clause = text.slice(from ? sentence.start + from.index + from[0].length : sentence.start, to ? end + to.index : sentence.end)
    return CAME.test(clause) && !NOT_SO.test(clause) ? [{ start: sentence.start, end: sentence.end, written: said.trim(), day }] : []
  })
  return found.filter((one, at) => found.findIndex(({ written, day }) => written === one.written && day === one.day) === at).sort((a, b) => a.start - b.start)
}
/** In Polish the day stands there by itself: "wpłynęło 2 grudnia". */
const isOnDay = (before: string, sentence: string): boolean => ON.test(before) || /[ąćęłńśźż]/iu.test(sentence)

// --- Too late -------------------------------------------------------------------------------------------------------------------------------

const TOO_LATE = new RegExp(whole([
  String.raw`too late|(?:after|outside|past) (?:the|our|your) (?:\p{L}+ ){0,3}(?:deadline|period|time limit|term)|(?:deadline|period|time limit|term) (?:(?:has|had|is|was) )?(?:already )?(?:passed|expired|ended|over)|missed (?:the|your) (?:\p{L}+ ){0,2}(?:deadline|date)|not (?:received |arrived |come )?in time|no longer in time`,
  String.raw`zu spät|verspätet|verfristet|(?:nicht|nicht mehr) (?:frist|recht|form- und frist)gerecht|nicht (?:mehr )?(?:rechtzeitig|innerhalb der (?:\p{L}+ )?\p{L}*frist)|\p{L}*frist (?:\p{L}+ ){0,6}?(?:abgelaufen|verstrichen|versäumt|überschritten|vorbei)|nach ablauf (?:der|ihrer|unserer) (?:\p{L}+ )?\p{L}*frist|(?:abgelaufen|verstrichen)e[nr]? \p{L}*frist`,
  String.raw`trop tard|hors délai|tardi(?:f|ve|vement)|délai (?:\p{L}+ ){0,5}?(?:dépassé|expiré|écoulé|passé)|après (?:l['’]expiration|la date limite|la fin) (?:\p{L}+ ?){0,3}`,
  String.raw`demasiado tarde|fuera de(?:l)? plazo|extemporáne[oa]|plazo (?:\p{L}+ ){0,5}?(?:vencido|venció|expirado|expiró|terminado|finalizado)`, String.raw`troppo tardi|fuori termine|oltre (?:il|i) termin[ei]|tardiv[oa]|termine (?:\p{L}+ ){0,5}?(?:scaduto|decorso|trascorso)`,
  String.raw`te laat|buiten de (?:\p{L}+ )?termijn|termijn (?:\p{L}+ ){0,5}?(?:verstreken|verlopen|voorbij)|niet (?:meer )?op tijd`, String.raw`tarde demais|demasiado tarde|fora d[eo] prazo|prazo (?:\p{L}+ ){0,5}?(?:expirou|expirado|terminou|passou|ultrapassado)|intempestiv[oa]`,
  String.raw`za późno|po (?:upływie )?terminu|po terminie|termin (?:\p{L}+ ){0,4}?(?:minął|upłynął)|nie w terminie|spóźnion[ey]`,
].join('|')), 'iu')
/** We say sorry for ourselves: "our delivery came too late", "entschuldigen Sie unsere verspätete Antwort". */
const OF_US = new RegExp(whole([
  String.raw`(?:our|my|this) (?:\p{L}+ )?(?:delivery|reply|answer|response|parcel|technician|payment|refund)|(?:we|i) (?:are|were|have been|reply|answer|replied|answered|delivered)(?= )|sorry for (?:the|our) (?:late|delay)`,
  String.raw`(?:unsere|meine|diese|die) (?:\p{L}+ )?(?:lieferung|antwort|rückmeldung|zahlung|erstattung)|(?:wir|ich) (?:haben|sind|antworten|melden)(?= )|geliefert|verspätete[nr]? (?:lieferung|antwort|rückmeldung)`,
  String.raw`(?:notre|ma) (?:livraison|réponse)|nuestra (?:entrega|respuesta)|nostra (?:consegna|risposta)|(?:onze|ons) (?:levering|antwoord)|nossa (?:entrega|resposta)|nasz[ae] (?:dostaw\p{L}+|odpowied\p{L}+)`,
].join('|')), 'iu')

/** Where a text says to somebody that they were too late. */
export const saidTooLate = (text: string): Array<Stretch & { written: string }> =>
  sentencesOf(text).flatMap(({ start, end }) => {
    const written = text.slice(start, end).trim()
    return TOO_LATE.test(written) && !OF_US.test(written) ? [{ start, end, written }] : []
  })
/** Whether a day stands in a text, in whatever way it is written. */
export const namesDay = (text: string, day: string): boolean => factsIn(text, { hasNames: false }).some(({ kind, readings, year }) => kind === 'date' && readings.includes(day.slice(5)) && (year === undefined || year === day.slice(0, 4)))
