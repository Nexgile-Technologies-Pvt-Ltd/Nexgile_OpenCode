/**
 * The two words for "you" that some languages have, one for friends and one for everybody else (#2215, docs/agents/unfinished-letters.md#du-and-sie). Only
 * words that are nothing else stand here: the French "vous" can be several friends, the Spanish "su" is his, her and your. A new word, or another language,
 * needs one sentence that is found and an honest one that is not.
 */
export const LANGUAGES_WITH_TWO = ['de', 'fr', 'es', 'it', 'nl', 'pt', 'pl'] as const
export type LanguageWithTwo = (typeof LANGUAGES_WITH_TWO)[number]
export type FormOfYou = 'close' | 'formal'

const word = (words: string, flags = 'giu'): RegExp => new RegExp(String.raw`(?<![\p{L}\p{N}_/@.&-])(?:${words})(?![\p{L}\p{N}_@])`, flags)
/** Written with a capital in the middle of a sentence: "Sie" at its beginning can be "she" and "they", and nobody can tell. */
const INSIDE = String.raw`(?<=[\p{L}\p{N},;)%€][ \t]{1,2}|[\p{Ll},]\n)`
const capital = (words: string): RegExp => new RegExp(String.raw`${INSIDE}(?:${words})(?![\p{L}\p{N}_@-])`, 'gu')

export interface FormWords {
  /** For friends, children and colleagues. */
  close: readonly RegExp[]
  /** For everybody else. */
  formal: readonly RegExp[]
  /** The same words as they begin, for a text that is still being written. */
  begins: Readonly<Record<FormOfYou, string>>
  /** How a company writes down which one it uses: with a word for it, or with the word itself. */
  rules: Readonly<Record<FormOfYou, { says: RegExp; itself: string }>>
  /** With one of these beside it, a rule holds for some people only. */
  when: RegExp
  /** With one of these before it, or right behind it, a rule says the other form. */
  not: string
  /** Only before it: "Sie" statt "du". */
  insteadOf: string
}

export const FORMS: Readonly<Record<LanguageWithTwo, FormWords>> = {
  de: {
    // not "das Café du Nord" and "Herr Du Pont": before a name or a noun only behind a word that leads to it, "wenn du Fotos hast", "Hast du Zeit"
    close: [
      word('dich|dir|dein(?:e[rsmn]?)?'),
      /(?<![\p{L}\p{N}_/@.&-]|(?:[Hh]errn?|[Ff]rau|Mr\.?|Ms\.?|Mrs\.?|Dr\.?) )(?:[Dd]u|DU)(?![\p{L}\p{N}_@]| \p{Lu})/gu,
      /(?<=^|[\n.!?,:;(–—-] ?|(?<!\p{L})(?:\p{Ll}+|\p{Lu}\p{Ll}*st|Wenn|Falls|Ob|Weil|Dass|Wie|Was|Wo|Wann|Sobald|Solange|Damit|Da|Und|Oder|Aber|Dann|Hier|Bitte) )[Dd]u(?= \p{Lu})/gu,
    ],
    // "Könnt Ihr" and "wenn Ihr kommt" are several friends
    formal: [capital(String.raw`Sie|Ihnen|Ihre[rsmn]?|(?<!(?:[Hh]abt|[Ss]eid|[Kk]önnt|[Ww]ollt|[Mm]üsst|[Dd]ürft|[Ss]ollt|[Mm]ögt|[Ww]isst|[Ww]erdet|[Ww]art|[Hh]attet|[Kk]önntet|[Ww]ürdet) )Ihr(?= (?:\p{Lu}|\p{Ll}+(?:e[rs]?|es) \p{Lu}))`)],
    begins: { close: 'du dich dir deiner deines deinem deinen', formal: 'Sie Ihnen Ihrer Ihres Ihrem Ihren' },
    rules: { close: { says: word('(?:duzen|duzt|duze|geduzt|du-form)(?! (?:uns|euch|einander|sich)(?!\\p{L}))'), itself: '[Dd]u' }, formal: { says: word('(?:siezen|siezt|sieze|gesiezt|sie-form|höflichkeitsform)(?! (?:uns|euch|einander|sich)(?!\\p{L}))'), itself: 'Sie' } },
    when: word('wenn|falls|sofern|sobald|wer|außer|je nachdem|ob|solange'),
    not: 'nicht|nie|niemals|kein(?:e[rsmn]?)?|niemand(?:en)?',
    insteadOf: 'statt|anstatt|ohne',
  },
  fr: {
    close: [word('tu|toi|te|tes'), word(String.raw`(?<!(?:le|un|ce|du|au|quel|bon|même|d['’]un) )(?:ton|ta)(?= \p{L})`), /(?<!\p{L})t['’]\p{L}+/giu],
    formal: [word('votre')],
    begins: { close: "tu toi te tes ton ta t’ t'", formal: 'votre' },
    rules: { close: { says: word('tutoie[rsz]?|tutoyer|tutoyons|tutoyez|tutoiement'), itself: '[Tt]u' }, formal: { says: word('vouvoie[rsz]?|vouvoyer|vouvoyons|vouvoyez|vouvoiement'), itself: '[Vv]ous' } },
    when: word('si|quand|lorsque|sauf|selon|quiconque'),
    not: "ne|n['’]|pas|jamais|(?<!(?:la|une|cette|chaque|toute) )personne",
    insteadOf: 'sans|au lieu de',
  },
  es: {
    close: [word('tú|tu|tus|ti|contigo|tuy[oa]s?|te')],
    formal: [word('usted'), /(?<!\p{L})Uds?\.(?!\p{L})/gu],
    begins: { close: 'tú tus ti contigo tuyos tuyas te', formal: 'usted Uds.' },
    rules: { close: { says: word('tutea|tutear|tuteamos|tuteo|tutees|tutee'), itself: '[Tt]ú' }, formal: { says: word(String.raw`(?:trat|habl|dir[ií])\p{L}* (?:\p{L}+ ){0,5}de usted`), itself: '[Uu]sted' } },
    when: word('si|cuando|salvo|excepto|según|quien'),
    not: 'no|nunca|jamás|nadie|ningún',
    insteadOf: 'sin|en lugar de|en vez de',
  },
  it: {
    close: [word('tu|ti|te|tuo|tua|tuoi|tue')],
    formal: [capital(String.raw`Lei|Le(?! \p{Lu})|La(?= (?:ringrazi|preg|inform|contatt|richiam|invit|aspett|salut)\p{L}*)|Suo|Sua|Suoi|Sue`)],
    begins: { close: 'tu ti te tuo tua tuoi tue', formal: 'Lei Le La Suoi Sua Sue' },
    rules: { close: { says: word('del tu'), itself: '[Tt]u' }, formal: { says: word('del lei'), itself: 'Lei' } },
    when: word('se|quando|salvo|tranne|eccetto|secondo|chi'),
    not: 'non|mai|nessuno',
    insteadOf: 'senza|invece',
  },
  nl: {
    close: [word('jij|jou|jouw|je')],
    formal: [word('uw'), /(?<![\p{L}\p{N}.&-])u(?![\p{L}\p{N}.&-])/giu],
    begins: { close: 'jij jouw je', formal: 'u uw' },
    rules: { close: { says: word('tutoyeer|tutoyeren|tutoyeert'), itself: '[Jj](?:e|ij)' }, formal: { says: word('vousvoyeer|vousvoyeren|beleefdheidsvorm|u-vorm'), itself: '[Uu]' } },
    when: word('als|wanneer|indien|behalve|tenzij|wie'),
    not: 'niet|nooit|geen|niemand',
    insteadOf: 'zonder|in plaats van',
  },
  pt: {
    close: [word('tu|ti|contigo|teus?|tuas?|te')],
    // "a senhora Silva" is somebody else
    formal: [word(String.raw`(?:[OoAaÀà]|[Aa]o|[Dd][oa]|[Nn][oa]|[Pp]el[oa]) senhora?(?! \p{Lu})`, 'gu'), word('vossa excelência')],
    begins: { close: 'tu ti contigo teus tuas te', formal: 'senhora senhor' },
    rules: { close: { says: word('por tu|tutear'), itself: '[Tt]u' }, formal: { says: word('por (?:o senhor|senhora?|você)|tratamento formal'), itself: '(?:[Oo] )?[Ss]enhora?' } },
    when: word('se|quando|salvo|exceto|conforme|quem'),
    not: 'não|nunca|ninguém',
    insteadOf: 'sem|em vez de',
  },
  pl: {
    // "ci" are also "those", and "pan Nowak" is somebody else
    close: [word('ciebie|cię|tobie|tobą|tw(?:ój|oja|oje|ojego|ojej|oją|oim|oich|oimi)|możesz|chcesz|masz|jesteś'), capital('Ci|Ty')],
    formal: [word(String.raw`(?:[Pp]ana|[Pp]ani|[Pp]anu|[Pp]anem|[Pp]anią|[Pp]aństwu|[Pp]aństwa|[Pp]an|[Pp]aństwo|[Pp]ańsk(?:i|a|ie|iego|iej|ą|im|ich))(?! \p{Lu})`, 'gu')],
    begins: { close: 'ciebie cię Ci Ty tobie tobą twój twoja twoje twojego twojej twoją twoim twoich twoimi możesz chcesz masz jesteś', formal: 'pana pani panu panem panią państwu państwa państwo pański pańska pańskie pańskiego pańskiej pańską pańskim pańskich' },
    rules: { close: { says: word('na ty|per ty'), itself: '[Tt]y' }, formal: { says: word('per pan(?:/pani)?|forma grzecznościowa|formy grzecznościowej|pan/pani'), itself: 'Pan(?:/Pani)?' } },
    when: word('jeśli|jeżeli|gdy|kiedy|chyba|oprócz|kto'),
    not: 'nie|nigdy|nikogo|nikomu',
    insteadOf: 'bez|zamiast',
  },
}

/** "Use the informal form of address", whatever the language of the letters is. A tone can be informal and say "Sie". */
export const IN_ENGLISH: Readonly<Record<FormOfYou, RegExp>> = {
  close: word(String.raw`informal (?:form of (?:address|you|speech)|["“]?you["”]?|way of addressing|pronouns?)|address(?:es|ed|ing)? (?:\p{L}+ ){1,3}informally|first[- ]name terms`),
  formal: word(String.raw`formal (?:form of (?:address|you|speech)|["“]?you["”]?|way of addressing|pronouns?)|address(?:es|ed|ing)? (?:\p{L}+ ){1,3}formally`),
}
export const WHEN_IN_ENGLISH = word('if|when|whenever|unless|except|depending|whoever|whether')
const NOT_IN_ENGLISH = "not|never|don['’]t|no|no one|nobody|without|avoid|instead of|rather than"
/** "nicht duzen", `never "du"`, `"Sie" instead of "du"`, and behind it "duze niemanden". */
export const notBefore = (words: string): RegExp => new RegExp(String.raw`(?<!\p{L})(?:${words}|${NOT_IN_ENGLISH})(?!\p{L})[^.,;:\n]{0,24}$`, 'iu')
export const notBehind = (words: string): RegExp => new RegExp(String.raw`^["“”„«»'‘’*]*\s{1,2}(?:\p{L}+ ){0,3}(?:${words}|nobody|no one|never)(?!\p{L})`, 'iu')
/** What can come behind it when no quotation marks stand around it: the end, or a word that goes on with the rule. */
const GOES_ON = String.raw`(?=\s*(?:$|[.,;:!?)\n]|(?:an|aan|and|und|en|et|y|e|a|or|oder|not|nicht|niet|pas|non|no|statt|instead|rather|in|bei|gegenüber|always|immer)(?!\p{L})))`
const LEADS_TO_IT = String.raw`[Mm]it|[Pp]er|[Aa]nrede ?(?::|ist)|[Aa]nsprache ?(?::|ist)|[Aa]ddress [^.\n]{0,40}(?:with|as)|(?:[Uu]se|[Ss]ay|[Ww]rite)(?: the)?|[Dd]i[st](?:es)?|[Uu]sa|[Mm]et|[Zz]eg|[Ss]chrijf|[Ss]chreibe?|[Gg]ebruik`
const QUOTE = '["“”„«»‘’*]'
/** `with "du"`, "per Du", "Anrede: Sie", « vous »: the word itself is meant, and nobody is spoken to with it. A letter in quotation marks, such as "u", is no such word. */
export function itselfIn(words: string, isLetter = false): RegExp {
  const inQuotes = String.raw`${QUOTE}\s?(?:${words})\s?${QUOTE}`
  return new RegExp(String.raw`${isLetter ? `(?<=(?<!\\p{L})(?:${LEADS_TO_IT}|not|niet|never|nooit|no) )${inQuotes}` : inQuotes}|(?<=(?<!\p{L})(?:${LEADS_TO_IT}) )(?:${words})(?![\p{L}'’])${GOES_ON}`, 'gu')
}
