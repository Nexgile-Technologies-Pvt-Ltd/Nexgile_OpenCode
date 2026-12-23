/**
 * Which labels of a Confluence page say how confidential it is (SRC-15). A page's labels are mostly topics (`release-notes`,
 * `team-atlas`), and a topic without a rule would keep most of a wiki from the agent. So a label counts when its name speaks of
 * confidentiality, when an Admin added it, or when the organisation has every label count.
 *
 * A label of Confluence is one word in small letters, with `-` or `_` for spaces.
 */

/** A name, or a word of the lists here, without accents and in small letters. */
const plain = (text: string): string => text.normalize('NFKD').replace(/\p{Mn}+/gu, '').toLowerCase().replaceAll('ß', 'ss').replaceAll('ł', 'l')

/** The beginnings of words that say it wherever they stand: `confidential-hr`, `streng-vertraulich`. */
const SAYS_SO = [
  'confidenti', 'confidencial', 'confidenzial', 'konfidenti', 'konfidents', 'konfidensiel', 'konfidencial', 'vertraulich', 'vertrouwelijk', 'riservat', 'sigilos', 'poufn', 'fortrolig', 'luottamuk', 'gizli', 'embargo', 'конфиденц', 'секретн', '機密', '机密', '社外秘', '保密', '기밀', 'סודי', 'سري',
].map(plain)
/** Whole words that say it, unless they stand beside a topic: `internal` and `internal-use-only`, and not `internal-tools`. */
const SAYS_SO_ALONE = new Set(
  plain(
    'internal intern interne interno interna intranet secret geheim geheime geheimnis secreto secreta segreto segreta segreta tajne wewnetrzne restricted restreint restringido restrito restritto eingeschraenkt eingeschrankt sensitive sensibel sensible ' +
    'private privat prive privado privato classified unclassified proprietary privileged nda pii tlp verschlusssache dienstgebrauch nfd noai nocopy noexport ' +
    'внутренний внутреннее 内部 秘 대외비'
  ).split(' '),
)
/** Words that stand beside them without being a topic. */
const BESIDE = new Set(
  plain(
    'strictly highly very top most only for the use of eyes your our own not no do dont ai ia ki llm copy copying share sharing export external externally publish company corporate business org organisation organization ' +
    'level class classification label data information info document content page red amber green clear white strict eyes only ' +
    'streng nur fur fuer den die das der vs gebrauch dienst nicht kein keine weitergeben kopieren firma ' +
    'usage pas ne copier uso solo sin non con per scisle tylko do uzytku'
  ).split(' '),
)

/** Phrases that say what may happen to the page, without a word from above. */
const PHRASES = [/\b(?:no|not for|without) (?:ai|llm|copy|copying|export)\b/, /\bdo ?n[o']?t (?:copy|share|export)\b/, /\bai (?:excluded|forbidden|off limits)\b/, /\b(?:keine|nicht fur|nicht fuer|ohne) ki\b/, /\b(?:pas d|sans|sin|no) ia\b/]

const wordsOf = (name: string): string[] => plain(name).split(/[^\p{L}\p{N}']+/u).filter(Boolean)

export function speaksOfConfidentiality(name: string): boolean {
  const words = wordsOf(name)
  if (words.some((word) => SAYS_SO.some((start) => word.startsWith(start) || (/[^\u0000-\u024f]/.test(start) && word.includes(start))))) return true
  if (PHRASES.some((phrase) => phrase.test(words.join(' ')))) return true
  return words.some((word) => SAYS_SO_ALONE.has(word)) && words.every((word) => SAYS_SO_ALONE.has(word) || BESIDE.has(word) || /^\d{1,2}$/.test(word))
}

/** Names of labels for what everybody may see, or for what is nothing special in a company: the least strict ones of Microsoft Purview, in the languages it has them in. */
const ORDINARY = new Set(
  plain('public general personal unrestricted open non-business offentlich oeffentlich allgemein personlich persoenlich offen publico publica general generale pubblico pubblica personale publique general generale personnel algemeen openbaar persoonlijk publiczny ogolne osobiste offentlig allman generel generell').split(' '),
)

/** Whether people are asked before text from a file with a label of this name is shown (TRC-9), until an Admin says otherwise. */
export const asksByName = (name: string): boolean => !ORDINARY.has(plain(name).trim())
