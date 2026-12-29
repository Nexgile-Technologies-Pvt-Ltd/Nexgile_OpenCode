/** The words that say that a number is one to call: a number of a country alone (`0431 1234567`) looks like any other. */

/** The names of such a number, as they stand before it, over a column, and in the name of a field. */
const NAMES = String.raw`t[ée]l|telefon(?:nummern?|nr|i?n?os?)?|telephone(?: numbers?)?|telefoon(?:nummers?)?|tel[ée]fonos?|t[ée]l[ée]phones?|(?:mobile |cell )?phones?(?:[ _-]?(?:numbers?|no|nr))?|mobil(?:nummern?|telefon)?|mobile(?:[ _-]?(?:numbers?|no|nr))?|m[óo]vil|celular(?:e)?|cellulare|handys?|handynummern?|festnetz(?:nummer)?|natel|fax(?:[ _-]?(?:number|no|nr)|nummer)?|rufnummern?|komórk\p{L}{0,3}|contact number|whatsapp`
/** Where somebody asks for a call. */
const ASKS = String.raw`tlf|tfno|ph|mob|mobilfunk|gsm|sms|cell|call|ll[áa]m[ae]n?(?:me|nos)?|durchwahl|portable|erreich(?:e|t|en|bar)|ruf(?:e|t|en)?|anruf(?:e|en)?|(?:reach|ring|text|phone) (?:me|us|him|her|them)|unter der nummer|(?:my|our|his|her) number|(?:meine|unsere|seine|ihre) nummer`

/** With other words between it and the number: `Telefon tagsüber: `, `Sie erreichen mich unter ` */
export const PHONE_WORDS = new RegExp(String.raw`(?<!\p{L})(?:${NAMES}|${ASKS})(?!\p{L})[^\p{N}\n]{0,30}$`, 'iu')
/** With nothing but signs between them. Then every number is one, also where those of a country begin with any digit: `Telefon: 22 123 45 67` */
export const PHONE_WORDS_SURE = new RegExp(String.raw`(?<!\p{L})(?:${NAMES})(?<!whatsapp)(?:[ .-]{0,2}n[ro]\.?)?["'’]?[\s.:=|]{1,4}["'’]?$`, 'iu')
/** `T: 0431 …`, `M 0171 …` at the foot of a letter */
export const PHONE_LETTER = /(?:(?<![\p{L}\p{N}])[TMFPH][:.]|^[ \t>|*]*[TMFPH])[ \t]{1,2}$/u
/** `… oder 0171 1234567`: behind a number that is one, another one stands. */
export const PHONE_AND = /^\s{0,2}(?:[,;/|]|oder|or|und|and|bzw\.?|ou|et|o|y|e)?\s{0,2}(?:\(?(?:unter|at|on|privat|dienstlich|abends|tagsüber|home|work|office|evenings)\)?:?\s)?$/iu
/** The head of a column and the name of a field: `Telefon privat`, `work phone`, `customer.mobile` */
export const PHONE_FIELD = new RegExp(String.raw`(?<!\p{L})(?:(?:work|home|office|business)?(?:${NAMES}))(?!\p{L})(?! ?(?:model|modell|typ|type|brand|marke|vertrag|contract|plan|tarif|name|os|app|cost|costs|kosten|price|preis|count|anzahl|id)(?!\p{L}))`, 'giu')
