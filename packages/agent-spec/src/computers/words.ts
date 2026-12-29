/**
 * Buttons that a person always looks at before an agent presses them on a computer: they cost money, delete something or accept terms. The
 * program in the box decides by the same words and by what the page would send (infra/agent-runtime/browser/words.ts, and
 * infra/tests/agent-computer-words.test.ts holds both alike). The check says it before the release, so that nobody believes a step would press
 * "Buy" without a question.
 */
const PAYS = /(?<!\p{L})(?:pay|buy|purchase|donate|check ?out|order now|place (?:your |my |the )?order|(?:jetzt |kosten|zahlungs)pflichtig|jetzt bestellen|jetzt kaufen|kaufen|bezahlen|zur kasse|spenden|payer|acheter|commander|passer (?:la |ma )?commande|pagar|comprar|finalizar compra|realizar pedido|paga|pagare|acquista|ordina ora|betalen|kopen|afrekenen|bestelling plaatsen|zapłać|kup teraz|kupuję|zamawiam|betala|köp|betal|køb|zaplatit|koupit)(?!\p{L})/iu
const ORDERS = /^(?:order|bestellen|commander|pedir|ordina|bestellen?|zamów|beställ|bestil|objednat|encomendar)(?: (?:now|this|it|all|\d+))?$/iu
const DELETES = /(?<!\p{L})(?:delete|remove|erase|discard|destroy|terminate|unsubscribe|deactivate|close (?:my |the |this )?account|cancel (?:my |the |this )?(?:order|subscription|booking|contract|account|membership)|löschen|entfernen|vernichten|stornieren|kündigen|abbestellen|verwerfen|konto schließen|supprimer|effacer|résilier|se désabonner|eliminar|borrar|anular|darse de baja|elimina|cancella|disdici|verwijderen|opzeggen|usuń|skasuj|ta bort|radera|slet|smazat)(?!\p{L})/iu
const TERMS = /(?<!\p{L})(?:accept|agree|consent|i have read|sign (?:the |this )?(?:contract|document|agreement)|e-?sign|akzeptier\p{L}*|zustimm\p{L}*|stimme .{0,40}zu|einverstanden|einwillig\p{L}*|gelesen und|unterschreib\p{L}*|unterzeichn\p{L}*|accepter|j['’]accepte|consentir|signer|aceptar|acepto|firmar|accetta|accetto|akkoord|accepteren|akceptuj\p{L}*|zgadzam|godkänn|accepterer?|souhlasím)(?!\p{L})/iu

export const ALWAYS_ASKED = ['buy', 'delete', 'terms'] as const
export type AlwaysAsked = (typeof ALWAYS_ASKED)[number]
export const WORDS_THAT_ASK: Readonly<Record<AlwaysAsked, readonly RegExp[]>> = { buy: [PAYS, ORDERS], delete: [DELETES], terms: [TERMS] }

/** Why a button with these words is always asked about, or null. */
export const alwaysAsked = (words: string): AlwaysAsked | null => ALWAYS_ASKED.find((why) => WORDS_THAT_ASK[why].some((one) => one.test(words))) ?? null
