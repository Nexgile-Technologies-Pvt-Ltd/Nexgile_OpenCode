/**
 * What kind of house, firm or club something is, as it stands in its own name: `Café Morgenrot`, `Rettungswache Barmen`, `Union Steam Laundry`. The model has never
 * seen the name and is unsure of it. With such a word in a row of words with a capital, a little of its sureness is enough.
 */
import type { Lists as Names } from '../meaning/features.ts'
import { plainOf } from '../meaning/features.ts'
import type { Word } from '../meaning/words.ts'
import { isBetween } from './features.ts'

/** In small letters and without accents: the last part of a German word says it, `Tierrettung`, `Gemeinschaftspraxis`. */
const GERMAN =
  /(?:statte|netzwerk|club|klub|verein|verband|initiative|stiftung|gesellschaft|genossenschaft|gemeinschaft|gemeinde|bank|kasse|schule|gymnasium|akademie|institut|klinik|kliniken|klinikum|krankenhaus|praxis|zentrum|autohaus|gasthaus|kaufhaus|mobelhaus|heim|gasthof|landgasthof|hotel|pension|restaurant|cafe|pizzeria|wache|buro|werkstatt|kanzlei|notariat|agentur|supermarkt|baumarkt|handel|handlung|versand|verlag|museum|theater|kino|orchester|chor|galerie|archiv|bibliothek|bucherei|(?<!kunden)dienst|(?<!kunden)service|beratung|vermittlung|vermietung|verleih|verwaltung|reinigung|transporte|spedition|montage|betrieb|bau|werke|fabrik|manufaktur|brauerei|gartnerei|molkerei|rosterei|druckerei|schreinerei|tischlerei|schlosserei|metzgerei|backerei|konditorei|reederei|werft|apotheke|drogerie|optik|akustik|reisen|touristik|versicherung|versicherungen|rettung|kurier|weingut|kirche|kloster|kita|kindergarten|zeitung|gewerkschaft|kammer|innung)$/
/** English names end with it. */
const ENGLISH = new Set(
  `agency airlines airways alliance archive arms association academy bakery baths brewery bros brothers builders bureau butchers cabs cafe catering centre center chapel choir church cinema clinic club coaches college
  collective committee congregation consulting cooperative council couriers dairy electrical energy engineering estates farm farms federation ferries florists foods forge foundation freight furniture gallery garage guild gym
  haulage holidays homes hospice hospital hotel housing inn institute jewellers joinery kennels kitchen labs laundry library lodge logistics lounge mission motors museum network nurseries nursery opticians orchestra outfitters
  parish partners partnership pharmacy players plumbing polls practice press printers properties publishing radio rangers rentals removals rescue resort restaurant rovers sanctuary school schools seeds   society solicitors sons stables stores studio studios surgery surveyors tavern taxis theatre theater timber tours trading trust union united university vets vineyard vineyards wanderers workshop yard zoo`.split(/\s+/),
)
export const saysWhatHouse = (word: string): boolean => {
  const plain = plainOf(word)
  return GERMAN.test(plain) || ENGLISH.has(plain)
}

/** A longer row is a title. */
const MOST = 7
const isLarge = (word: Word | undefined): boolean => word !== undefined && /^\p{Lu}/u.test(word.text)

/** The rows of words with a capital that say so themselves, as the first word and the one behind the last. */
export function* housesIn(words: readonly Word[], names: Names): Generator<[first: number, last: number]> {
  for (let i = 0; i < words.length; i++) {
    if (!isLarge(words[i])) continue
    const goesOn = (at: number): number => (isLarge(words[at]) ? at + 1 : isBetween(words[at]?.text) && isLarge(words[at + 1]) ? at + 2 : isBetween(words[at]?.text) && isBetween(words[at + 1]?.text) && isLarge(words[at + 2]) ? at + 3 : at)
    let last = i + 1
    for (let next = goesOn(last); next > last; next = goesOn(last)) last = next
    // `Unser Café`: the first word of a sentence is large for another reason
    const isSmall = names.small.has(plainOf(words[i]!.text)) && (i === 0 || !/^[\p{L}\p{N}]/u.test(words[i - 1]!.text)) && !saysWhatHouse(words[i]!.text)
    const first = isSmall ? i + 1 : i
    if (last - first > 1 && last - first <= MOST && isLarge(words[first]) && words.slice(first, last).some(({ text }) => isLarge({ text } as Word) && saysWhatHouse(text))) yield [first, last]
    i = last - 1
  }
}
