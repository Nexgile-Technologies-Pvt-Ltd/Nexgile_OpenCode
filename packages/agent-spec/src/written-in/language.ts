/**
 * In which language somebody has written (docs/agents/their-language.md). From the letters and the small words that every sentence has: no model, and the same
 * answer each time. It says nothing where it is not sure, because whoever hears "wrong language" about a right letter does not listen the next time.
 */
import { WORDS as KNOWN } from '../judges/language.ts'

/** Letters that belong to one language, or to a few that `LETTERS_OF` tells apart. Japanese comes before Chinese, because it uses its signs too. */
const SCRIPTS: ReadonlyArray<[string, RegExp]> = [
  ['ja', /[\p{sc=Hiragana}\p{sc=Katakana}]/gu], ['ko', /\p{sc=Hangul}/gu], ['zh', /\p{sc=Han}/gu], ['ar', /\p{sc=Arabic}/gu], ['he', /\p{sc=Hebrew}/gu], ['el', /\p{sc=Greek}/gu], ['th', /\p{sc=Thai}/gu], ['hi', /\p{sc=Devanagari}/gu],
  ['bn', /\p{sc=Bengali}/gu], ['ta', /\p{sc=Tamil}/gu], ['te', /\p{sc=Telugu}/gu], ['gu', /\p{sc=Gujarati}/gu], ['pa', /\p{sc=Gurmukhi}/gu], ['kn', /\p{sc=Kannada}/gu], ['ml', /\p{sc=Malayalam}/gu], ['si', /\p{sc=Sinhala}/gu],
  ['ka', /\p{sc=Georgian}/gu], ['hy', /\p{sc=Armenian}/gu], ['km', /\p{sc=Khmer}/gu], ['lo', /\p{sc=Lao}/gu], ['my', /\p{sc=Myanmar}/gu], ['am', /\p{sc=Ethiopic}/gu],
]
/** Persian and Urdu have letters of their own beside the Arabic ones. */
const LETTERS_OF: ReadonlyArray<[string, RegExp]> = [['ur', /[ٹڈڑںے]/u], ['fa', /[پچژگ]|ی(?!\p{L})/u]]

/** The most usual small words, beside those that a judge knows (`../judges/language.ts`). */
const MORE: Readonly<Record<string, string>> = {
  bg: 'и в на не се да за е от с че са ще как но по ми ви като който това този си съм сме има няма благодаря моля вас ни ли или при до така още само може бъде ако вече имам искам какво кога',
  ca: 'de la que el i en a els del les un per amb no una és al es o si són més com però aquest aquesta ha han està seva seu vostè gràcies nosaltres perquè molt també tinc hem li ens aquí quan si us plau',
  cy: 'yn y i a o ar yr mae ei wedi ac am bod ni ydy oes roedd gan fod eich gyda hwn nid os gwelwch dda diolch rydym fy chi eu hi fe wrth beth sut pan dim',
  et: 'ja on ei et see ta ma mis kui oli aga ka ning või te teie meie mul selle siis kas väga palun tänan oma kuid seda nad pole olen oled olema minu saab kõik veel',
  ga: 'an na a agus ar i is go tá sé ní bhí le do sí mé ag leis seo sin ach nach mar níl raibh agam agat tú muid go raibh maith céard cad cén faoi',
  hr: 'i je u na se da za su od s ne što kao ali koji iz ili bi sam smo ste nije to po do hvala molim vas vaš nam vam ga ako može bilo biti kako već samo imam što',
  id: 'yang dan di ini itu dengan untuk dari tidak dalam akan pada juga saya kami anda ke karena bisa ada sudah atau oleh telah bahwa lebih mereka terima kasih tolong apa belum harus kita dia',
  is: 'og að í er á sem til við það um af með ekki en var fyrir ég þú hann hún eru við þetta þér mér hefur ef eða þið okkur ykkur takk vinsamlegast hvað frá verður',
  lt: 'ir į kad yra tai su iš ne o bet kaip už ar jūs mes aš jis ji buvo nuo dėl prie savo taip pat jei ačiū prašome jūsų mūsų man turi bus gali kas labai',
  lv: 'un ir ka uz par ar no es tas bet kā lai vai jūs mēs viņš tā bija nav pie tikai šo kas man ja paldies lūdzu jūsu mūsu ļoti var būs esmu kad vēl',
  sk: 'a je sa na v že to s do z si som by ale ako tak sú po pre od nebo keď sme vás vám bude bol nie váš prosím ďakujeme ktorý iba už mi môže aj alebo čo aby pri',
  sl: 'in je v na se da za so s z ne ki pa bi tudi kot od po ali smo ste sem ni to še že če jih pri hvala prosim vas vaš vam lahko bo biti kako samo kaj imam nas',
  sr: 'и је у на се да за су од с не што као али који из или би сам смо сте није то по до хвала молим вас ваш нам вам га ако може било бити како већ само имам шта',
  vi: 'và của là không có cho được với những này tôi bạn một các để trong đã người khi chúng ta thì ở từ vui lòng cảm ơn xin như đang sẽ rất nhưng về đó làm gì anh chị',
}

/** With which words people ask and complain. A question to a shop is often no longer than "Gdzie jest moja paczka?". */
const ASKING: Readonly<Record<string, string>> = {
  cs: 'kde můj moje mám dobrý den objednávka zásilka balík faktura děkuji prosím kdy proč chci chtěl bych mi dostal ještě vrátit peníze',
  da: 'hvor min mit mine hej pakke ordre faktura tak hvornår hvorfor jeg vil gerne har ikke fået kunne pengene tilbage hvordan hvad',
  de: 'wo mein meine meinen mir mich hallo guten tag wann warum wie was habe hat bestellung paket rechnung danke möchte würde gerne noch geld zurück bitte kein keine schon bekommen diese',
  en: 'where my me hello hi when why how what do does did has order parcel invoice thanks want like still money back get got been they which could there',
  es: 'dónde mi mis hola buenos días cuándo cómo qué pedido paquete factura quiero quisiera gracias todavía dinero tengo he puedo puede ha llegado recibido hay esta',
  fi: 'missä minun hei tilaus paketti lasku milloin miksi miten mitä haluan haluaisin kiitos vielä rahat takaisin saanut voitteko voinko onko minulla',
  fr: 'où mon ma mes bonjour quand pourquoi comment quel commande colis facture voudrais veux encore argent je ai pas reçu suis être peux pouvez bien cet sont',
  hu: 'hol saját jó napot mikor miért hogyan mit rendelés rendelésem csomag csomagom számla szeretnék szeretném köszönöm pénz vissza kaptam van tudnák nekem',
  it: 'dove mio mia miei ciao buongiorno quando perché come cosa ordine pacco fattura vorrei voglio ancora soldi ho hai hanno ricevuto posso potete questo questa',
  nl: 'waar mijn mij hallo goedendag wanneer waarom hoe wat bestelling pakket factuur dank wil graag nog geld terug heb heeft ontvangen kan kunt geen deze',
  no: 'hvor min mitt mine hei pakke pakken ordre bestilling faktura når hvorfor hvordan hva jeg vil gjerne fått pengene tilbake kan dere',
  pl: 'gdzie mój moja moje mam dzień dobry kiedy dlaczego jak co chcę chciałbym chciałabym zamówienie paczka paczki faktura fakturę dziękuję proszę jeszcze pieniądze zwrot mi mnie dostałem dostałam czy jestem',
  pt: 'onde meu minha meus olá bom dia quando porque como qual pedido encomenda fatura quero queria gostaria obrigada ainda dinheiro tenho recebi posso pode podem está',
  ro: 'unde meu mea mele bună ziua când cum ce comanda comandă colet coletul factura factură vreau aș dori încă bani înapoi am primit îmi puteți',
  ru: 'где мой моя моё мои мне здравствуйте добрый день когда почему что заказ посылка счёт счет хочу хотел бы ещё деньги вернуть получил можете меня есть это',
  sv: 'var min mitt mina hej när varför hur vad beställning paket paketet faktura skulle vilja gärna fått pengarna tillbaka tack vill kan ni inte',
  tr: 'nerede benim bana merhaba ne zaman neden nasıl sipariş siparişim paket kargom fatura istiyorum teşekkürler hala para geri almadım aldım var mı mi miyim bunu',
  uk: 'де мій моя моє мої мені добрий день коли чому що замовлення посилка рахунок хочу хотів би ще гроші повернути отримав можете мене є це дякую',
}

const LISTS = [...new Set([KNOWN, MORE, ASKING].flatMap(Object.keys))].map((language) => [language, new Set([KNOWN, MORE, ASKING].flatMap((words) => (words as Record<string, string>)[language]?.split(' ') ?? []))] as const)
/** In how many languages a word is one of these. */
const SHARED = new Map<string, number>()
for (const [, words] of LISTS) for (const word of words) SHARED.set(word, (SHARED.get(word) ?? 0) + 1)
/** A word that stands in every sentence of some language, such as "the" and "nicht": it says nothing about what a sentence speaks of. */
export const isSmallWord = (word: string): boolean => SHARED.has(word)
const KNOWN_TO = new Map<string, string[]>()
for (const [language, words] of LISTS) for (const word of words) KNOWN_TO.set(word, [...(KNOWN_TO.get(word) ?? []), language])

/** Letters that stand in this language and in few others: they decide where the small words are nearly the same. */
const OWN_LETTERS: ReadonlyArray<[RegExp, readonly string[]]> = [
  [/[іїєґ]/gu, ['uk']], [/[ыэё]/gu, ['ru']], [/[ђјљњћџ]/gu, ['sr']], [/[ěřů]/gu, ['cs']], [/[ľĺŕô]/gu, ['sk']], [/[ąęłńśźż]/gu, ['pl']], [/[ćđ]/gu, ['hr']], [/[ãõ]/gu, ['pt']], [/ñ|¿|¡/gu, ['es']], [/[ğış]/gu, ['tr']],
  [/[țșăţş]/gu, ['ro']], [/[őű]/gu, ['hu']], [/[þð]/gu, ['is']], [/[āēīūķļņģ]/gu, ['lv']], [/[ėįųū]/gu, ['lt']], [/ß/gu, ['de']], [/[æø]/gu, ['da', 'no']], [/[ơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/gu, ['vi']], [/l·l/gu, ['ca']], [/[œ]/gu, ['fr']],
]

/** Whoever reads one of them reads the others, and short texts of them look the same. */
const NEAR: readonly (readonly string[])[] = [['da', 'no'], ['cs', 'sk'], ['hr', 'sr']]
/** One name for languages that count as one here. */
const near = (language: string): string => NEAR.find((group) => group.includes(language))?.[0] ?? language
export const isSameLanguage = (one: string, other: string): boolean => near(one) === near(other)

const LOOKED_AT = 20_000
/** So many points, and so much of the words: two words of a name or of a title are no language. */
const LEAST_POINTS = 2
const LEAST_SHARE = 0.1
/** The best one has to be so much better than the next one that is another language. */
const CLEAR = 1.5
/** A letter that few others have counts like half a word. */
const LETTER_POINTS = 0.5

/** „…“, “…”, «…», »…« and "…", the last one also while it is still being written. An inch behind a number opens nothing. */
const QUOTED = /„[^“”]*(?:[“”]|$)|“[^”]*(?:”|$)|«[^»]*(?:»|$)|»[^«]*(?:«|$)|(?<![\p{L}\p{N}])["”](?=\S)[^"”]*(?:["”]|$)/gu
/** With fewer words of its own, a text is the quote: a whole letter that somebody has put in quotation marks. */
const LEAST_OWN = 3
/** A contract is quoted in its own language, and the answer about it is in the language of its other words. */
export function withoutQuotes(text: string): string {
  const own = text.replace(QUOTED, ' ')
  return (own.match(/\p{L}{2,}/gu)?.length ?? 0) < LEAST_OWN ? text : own
}

/** What no language is in: addresses, links, code, names of files, and what somebody else has written. */
const plainOf = (text: string): string => withoutQuotes(
  text
    .replace(/(`{3}|~{3})[\s\S]*?(?:\1|$)/gu, ' ')
    .replace(/`[^`\n]+`/gu, ' ')
    .replace(/^[ \t]*>.*$/gmu, ' ')
    .replace(/<[a-z!/][^>\n]{0,200}>/giu, ' ')
    .replace(/\b(?:https?:\/\/|www\.)\S+|(?<!\S)\S+@\S+|\$?\{[^}\n]{0,100}\}/giu, ' '),
)

/** What speaks for each language that is written in Latin or Cyrillic letters, the most first. */
function weighed(text: string): { words: number; points: Array<[language: string, points: number]> } {
  const words = text.toLowerCase().replaceAll('i̇', 'i').match(/\p{L}+/gu) ?? []
  const points = new Map<string, number>()
  const add = (language: string, more: number): void => void points.set(language, (points.get(language) ?? 0) + more)
  for (const word of words) for (const language of KNOWN_TO.get(word) ?? []) add(language, 1 / SHARED.get(word)!)
  const small = text.toLowerCase()
  for (const [signs, languages] of OWN_LETTERS) {
    const count = small.match(signs)?.length ?? 0
    for (const language of count === 0 ? [] : languages) add(language, count * LETTER_POINTS)
  }
  return { words: words.length, points: [...points].sort((a, b) => b[1] - a[1]) }
}

/** The language, by its short name such as `pl`. Null: there is too little to tell, or it could be two. */
export function writtenIn(given: string): string | null {
  const text = plainOf(given.slice(0, LOOKED_AT)).normalize('NFC')
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  if (letters === 0) return null
  const counts = SCRIPTS.map(([language, script]) => [language, text.match(script)?.length ?? 0] as const)
  const [kana, han] = [counts[0]![1], counts[2]![1]]
  // a few signs of kana are enough: a Japanese text is full of Chinese ones
  if (kana > 0 && kana + han > letters / 2) return 'ja'
  const script = counts.find(([, count]) => count > letters / 2)
  if (script) {
    // one word in other letters is a name
    if (script[1] < (script[0] === 'zh' || script[0] === 'ko' ? 4 : 8)) return null
    return script[0] === 'ar' ? (LETTERS_OF.find(([, sign]) => sign.test(text))?.[0] ?? 'ar') : script[0]
  }
  const { words, points: [best, ...others] } = weighed(text)
  if (best === undefined || best[1] < LEAST_POINTS || best[1] < words * LEAST_SHARE) return null
  const next = others.find(([language]) => !isSameLanguage(language, best[0]))
  return next === undefined || best[1] >= next[1] * CLEAR ? best[0] : null
}

/** Whether the first words of a text speak for one of these, long before anybody can say for sure. */
export function beginsLike(begun: string, languages: readonly string[]): boolean {
  const text = plainOf(begun).normalize('NFC')
  const script = SCRIPTS.find(([, signs]) => text.match(signs) !== null)
  const [best, next] = script ? [[writtenIn(text) ?? script[0], 1] as const] : weighed(text).points.filter(([language], at, all) => all.findIndex(([other]) => isSameLanguage(other, language)) === at)
  return best !== undefined && (next === undefined || best[1] > next[1]) && languages.some((one) => isSameLanguage(one, best[0]))
}
