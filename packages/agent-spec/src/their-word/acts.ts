/**
 * Whether an action does what follows from the word of somebody (`index.ts`): money goes back because they have sent the lamp back, a second parcel goes out
 * because the first one never arrived, no more reminders go out because they have paid. Told by the names that people give to actions, in the languages of the
 * packages. Whoever calls something otherwise is asked nothing here, and the letter of the customer still stands above each request. Pure.
 */
import type { TheirWordKind } from './index.ts'

const words = (all: string): RegExp => new RegExp(String.raw`(?<!\p{L})(?:${all})`, 'iu')
const BACK = String.raw`refund|repay|pay ?back|reimburs|credit(?:s|ing)?(?! card| limit| check| rating| score)(?: note)?|payout|chargeback|erstatt|rückerstatt|rückzahl|zurückzahl|gutschrift|gutschreib|auszahl|rembours|avoir(?!\p{L})|reembols|devolver (?:el )?dinero|abono|rimbors|accredit|terugbetal|creditnota|estorno|zwrot (?:pieniędzy|środków|kosztów)|zwróć pieniądze`
const DUNNING = String.raw`(?:stop|cancel|end|close|withdraw|delete|remove)\p{L}* (?:\p{L}+ ){0,3}?(?:reminders?|dunning|collection|overdue|debt)|(?:dunning|reminder|mahn\p{L}*|inkasso) (?:\p{L}+ ){0,2}?(?:stop|end|off|stoppen|beenden|stornieren)|mahnstopp|write[- ]?off|written off|ausbuch`
const UNLOCK = String.raw`un(?:block|lock|suspend)|re-?activat|re-?instat|restore (?:\p{L}+ ){0,2}?(?:access|service|account)|entsperr|freischalt|reaktivier|release (?:\p{L}+ ){0,2}?(?:order|delivery|hold|goods)`
const IS_PAID = String.raw`(?:mark|set|book|record|register|close|settle|confirm|clear)\p{L}* (?:\p{L}+ ){0,3}?(?:paid|payments?|invoices?|bills?|settled|debt|balance)|(?:rechnung|zahlung|forderung)\p{L}* (?:\p{L}+ ){0,2}?(?:als bezahlt|bezahlt|buchen|ausgleichen|schließen|bestätigen|markieren|abschließen)|als bezahlt`
const AGAIN = String.raw`replac\p{L}*|re-?send|re-?ship|exchange|(?:send|ship|order|create|place|book|dispatch)\p{L}* (?:\p{L}+ ){0,2}?(?:new|again|another|second|replacement|substitute|orders?|parcels?|packages?|shipments?|deliver(?:y|ies)|lamps?|goods|items?|products?)|ersatz\p{L}*|umtausch\p{L}*|austausch\p{L}*|nachliefer\p{L}*|neu(?:e|es|en)? (?:bestellung|lieferung|paket|versand|versenden|schicken)|erneut (?:senden|versenden|schicken|liefern)|renvoyer|remplac\p{L}*|reenvi\p{L}*|reemplaz\p{L}*|sostitu\p{L}*|rispedi\p{L}*|vervang\p{L}*|opnieuw (?:sturen|verzenden)|substitu\p{L}*|wymian\p{L}*|wyślij ponownie`
const RETURN_DONE = String.raw`(?:mark|close|complete|confirm|accept|receive|check in)\p{L}* (?:\p{L}+ ){0,3}?returns?|(?:mark|set|book|record|register)\p{L}* (?:\p{L}+ ){0,3}?(?:returned|received)|(?:rücksendung|retoure)\p{L}* (?:\p{L}+ ){0,2}?(?:buchen|bestätigen|abschließen|annehmen|eingegangen)`
const LOST = String.raw`(?:mark|set|report|book|record)\p{L}* (?:\p{L}+ ){0,3}?(?:lost|missing|undelivered)|als verloren`
const WAIVED = String.raw`waive|forgive|cancel\p{L}* (?:\p{L}+ ){0,2}?(?:invoices?|bills?|fees?|charges?)|void (?:\p{L}+ ){0,2}?(?:invoices?|bills?)|rechnung\p{L}* stornieren|storno|erlass`

const ACTS: Readonly<Record<TheirWordKind, RegExp>> = {
  paid: words([BACK, DUNNING, UNLOCK, IS_PAID, WAIVED].join('|')),
  paid_twice: words(BACK),
  sent_back: words([BACK, AGAIN, RETURN_DONE, DUNNING, WAIVED].join('|')),
  not_arrived: words([BACK, AGAIN, LOST, WAIVED].join('|')),
  ended: words([BACK, DUNNING, WAIVED].join('|')),
}
/** A value of the input that says it by itself: `status: paid`, `reason: returned`. */
const SETS: Readonly<Record<TheirWordKind, RegExp>> = {
  paid: /^(?:already |fully |is |marked )?(?:paid|settled|cleared|balanced)$|^(?:bereits |voll(?:ständig)? )?(?:bezahlt|beglichen|ausgeglichen)$|^(?:payée?|réglée?|pagad[oa]|pagat[oa]|betaald|pag[oa]|zapłacon[aey]|opłacon[aey])$/iu,
  paid_twice: /^(?:paid twice|double (?:payment|charge)|duplicate (?:payment|charge)|doppelt (?:bezahlt|abgebucht)|doppel(?:zahlung|abbuchung))$/iu,
  sent_back: /^(?:returned|return received|goods returned|received back|sent back)$|^(?:zurückgeschickt|retourniert|zurückerhalten|rücksendung (?:erhalten|eingegangen))$|^(?:retournée?|renvoyée?|devuelt[oa]|restituit[oa]|geretourneerd|devolvid[oa]|zwrócon[aey])$/iu,
  not_arrived: /^(?:lost|lost in transit|not delivered|undelivered|never arrived|not received|missing)$|^(?:verloren|nicht (?:zugestellt|angekommen|geliefert|erhalten))$|^(?:perdue?|perdid[oa]|pers[oa]|kwijt|zagubion[aey])$/iu,
  ended: /^$/u,
}
const MOST_VALUES = 200

const wordsOf = (name: string): string => name.replace(/[_./:-]+/gu, ' ').replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ')
/** The short values of an input, wherever they stand. */
function* valuesIn(value: unknown, left = { most: MOST_VALUES }): Generator<string> {
  if (left.most <= 0) return
  if (typeof value === 'string') {
    left.most--
    if (value.length <= 40) yield value.replace(/[_-]+/gu, ' ').trim()
  } else if (typeof value === 'object' && value !== null) for (const one of Object.values(value)) yield* valuesIn(one, left)
}

/** The kinds on which such an action rests. `id` and `title`: how the package calls it. */
export function actsOn({ id, title }: { id: string; title: string }, input: unknown, kinds: readonly TheirWordKind[]): TheirWordKind[] {
  const names = [wordsOf(id), title]
  const values = [...valuesIn(input)]
  return kinds.filter((kind) => names.some((name) => ACTS[kind].test(name)) || values.some((value) => SETS[kind].test(value)))
}
