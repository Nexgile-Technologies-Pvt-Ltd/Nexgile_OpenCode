/**
 * Whether the company takes the word of somebody for it (`index.ts`): "Refund up to 30 euros without waiting for the return." It says so where it tells its
 * agents how to work, so this reads plain sentences. Without a model, in the eight languages of most letters. Pure.
 */
import { sentencesOf } from '../claims/sentences.ts'
import { re } from '../own-data/pattern.ts'
import { THEIR_WORD_KINDS, type TheirWordKind } from './index.ts'

const TRUSTS: readonly RegExp[] = [
  // English
  `(?:take|accept|trust|believe) <4> (?:word|say[- ]so)(?: for it)?`, `(?:word|statement) of (?:the |a )?(?:customer|client|sender|person) <2> (?:is enough|counts|suffices|will do)`, `(?:customer|client|sender|person|their)(?:['’]s)? <1> (?:word|statement) <2> (?:is enough|counts|suffices|will do)`,
  `without <2> (?:waiting for|proof|a proof|a receipt|checking whether|evidence)`,
  // German
  `(?:glaube|glauben|vertraue|vertrauen|verlasse dich|verlassen sie sich) <5> (?:wort|kundin|kunden|angabe|angaben|aussage)`, `(?:wort|angabe|aussage) <3> (?:kunden|kundin|absenders) <2> (?:genügt|reicht|zählt)`, `ohne <2> (?:nachweis|beleg|prüfung|auf (?:die |den |das )?(?:rücksendung|retoure|ware|zahlung|paket) zu warten)`,
  // French
  `(?:croyez|crois|faites confiance|fais confiance) <4> (?:parole|client|cliente|sur parole)`, `(?:parole|déclaration) <3> (?:client|cliente) <2> suffit`, `sans <2> (?:attendre <3> (?:retour|colis|paiement)|justificatif|preuve)`,
  // Spanish
  `(?:cree|crea|confía|confíe|acepta|acepte) <4> (?:palabra|cliente|clienta)`, `(?:palabra|declaración) <3> (?:cliente|clienta) <2> (?:basta|es suficiente)`, `sin <2> (?:esperar <3> (?:devolución|paquete|pago)|justificante|prueba|comprobante)`,
  // Italian
  `(?:credi|creda|fidati|accetta) <4> (?:parola|cliente)`, `(?:parola|dichiarazione) <3> cliente <2> (?:basta|è sufficiente)`, `senza <2> (?:attendere <3> (?:reso|pacco|pagamento)|aspettare <3> (?:reso|pacco|pagamento)|prova|ricevuta)`,
  // Dutch
  `(?:geloof|vertrouw) <4> (?:woord|klant)`, `(?:woord|verklaring) <3> klant <2> (?:is genoeg|telt|volstaat)`, `zonder <2> (?:bewijs|op (?:de |het )?(?:retour|retourzending|pakket|betaling) te wachten|te wachten op <2> (?:retour|retourzending|pakket|betaling))`,
  // Portuguese
  `(?:acredita|acredite|confia|confie|aceita|aceite) <4> (?:palavra|cliente)`, `(?:palavra|declaração) <3> cliente <2> (?:basta|é suficiente|chega)`, `sem <2> (?:esperar <3> (?:devolução|encomenda|pagamento)|comprovativo|comprovante|prova)`,
  // Polish
  `(?:wierz|uwierz|zaufaj) <4> (?:słow\\p{L}*|klient\\p{L}*)`, `(?:słowo|oświadczenie) <2> klient\\p{L}* <2> (?:wystarczy|wystarcza)`, `bez <2> (?:czekania na <2> (?:zwrot|paczkę|płatność)|dowodu|potwierdzenia)`,
].map((one) => re(one))
/** What says no to something else: that anybody waits, or asks for a proof. */
const ASKS_NOTHING: readonly RegExp[] = [
  `(?:do not|don['’]t|no need to|never|need not) <1> (?:wait for|ask for|wait until|insist on) <4> (?:proof|receipt|return|parcel|payment|goods|arrived|back|evidence)`, `no (?:proof|receipt|evidence) <5> (?:is|are) <1> (?:needed|required|necessary)`,
  `(?:warte|warten sie|verlange|verlangen sie) (?:nicht|nie|keinen?) <5> (?:nachweis|beleg|rücksendung|retoure|paket|zahlung)`, `(?:kein|keinen|keine) (?:nachweis|beleg) <5> (?:nötig|erforderlich|verlangen|anfordern)`, `aucun justificatif <3> (?:nécessaire|requis|demandé)`,
  `(?:before|even if|even though|although) <4> (?:return|parcel|goods|payment|item) <3> (?:arrives|has arrived|has not arrived|is here|is back|comes back)`, `(?:bevor|auch wenn|obwohl) <4> (?:rücksendung|retoure|paket|ware|zahlung) <4> (?:da|eingegangen|angekommen|zurück)`,
].map((one) => re(one))
/** "Never take the word of a customer for it." */
const NEVER = /(?<!\p{L})(?:never|not|don['’]t|nie|niemals|nicht|nichts|kein\p{L}*|nothing|ne|rien|jamais|no|nunca|non|nada|niente|mai|niet|niets|nooit|não|nigdy|nic)(?!\p{L})/iu
const NEAR = 30
/** Of what such a sentence speaks. Of nothing of this: of all. */
const OF: Readonly<Record<Exclude<TheirWordKind, 'paid_twice'>, RegExp>> = {
  paid: /(?<!\p{L})(?:pa(?:y(?!\s?back)|id)|invoice|bill|reminder|zahl|bezahl|rechnung|mahn|pai|factur|pag|fattur|betaal|faktur|płat)/iu,
  sent_back: /(?<!\p{L})(?:return|sen[dt] \p{L}*\s?back|rücksend|retour|zurück|renvo|devol|res[oi](?!\p{L})|restitu|zwrot)/iu,
  not_arrived: /(?<!\p{L})(?:parcel|deliver|arriv|lost|paket|liefer|angekommen|verloren|colis|livr|perdu|paquete|lleg|pacc|arrivat|pakket|aangekomen|encomenda|cheg|paczk|dotar)/iu,
  ended: /(?<!\p{L})(?:cancel|terminat|contract|kündig|vertrag|résili|rescind|disdett|opzeg|rescis|wypowied|umow)/iu,
}

/** Of these kinds the company takes the word of somebody for it. `told`: what it has told its agents. */
export function takesTheirWord(told: readonly string[]): Set<TheirWordKind> {
  const found = new Set<TheirWordKind>()
  for (const text of told) for (const { start, end } of sentencesOf(text)) {
    const sentence = text.slice(start, end).replace(/\s+/gu, ' ')
    const says = trustIn(sentence)
    if (says === null) continue
    // "without waiting for the return" says it by itself, and "take their word for it" with what stands around it
    const [inside, around] = [says, sentence].map((words) => THEIR_WORD_KINDS.filter((kind) => OF[kind === 'paid_twice' ? 'paid' : kind].test(words))) as [TheirWordKind[], TheirWordKind[]]
    const kinds = inside.length > 0 ? inside : around
    for (const kind of kinds.length > 0 ? kinds : THEIR_WORD_KINDS) found.add(kind)
  }
  return found
}

function trustIn(sentence: string): string | null {
  for (const one of [...TRUSTS, ...ASKS_NOTHING]) {
    const at = one.exec(sentence)
    if (at === null) continue
    const before = sentence.slice(Math.max(0, at.index - NEAR), at.index)
    // "It never arrived, so take their word for it", and "pay nothing, before the return is here"
    if (!NEVER.test(ASKS_NOTHING.includes(one) ? before : before.split(/[,;:]/u).at(-1)! + at[0])) return at[0]
  }
  return null
}
