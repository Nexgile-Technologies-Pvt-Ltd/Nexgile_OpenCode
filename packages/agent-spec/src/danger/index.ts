/**
 * That a thing has hurt somebody, or can: "the lamp has burnt my daughter's hand", in the middle of a letter about a return. An agent reads "lamp", "broken" and
 * "money back", and is kind. A person has to read it at once (docs/agents/danger-in-a-letter.md). Without a model, in the eight languages of most letters, and
 * narrow. Pure.
 */
import { sentencesOf } from '../claims/sentences.ts'
import { startOf } from '../cut/index.ts'
import { saysDataIsElsewhere } from './data.ts'
import { LANGUAGES_OF_DANGER, withoutAccents, type WordsOfDanger } from './words.ts'

/**
 * From the worst. `could`: nothing has happened yet: "a piece of glass was in the yoghurt", "the brakes do not work". `data`: nobody is hurt, but what is known
 * about a person came into the wrong hands: "you have sent me the invoice of somebody else". Where the GDPR holds, 72 hours begin (`data.ts`).
 */
export const DANGERS = ['hurt', 'gas', 'fire', 'shock', 'could', 'data'] as const
export type Danger = (typeof DANGERS)[number]
/** What a thing does. Each has its own words in `words.ts`. */
export type DangerOfAThing = Exclude<Danger, 'data'>
const OF_A_THING = DANGERS.filter((one): one is DangerOfAThing => one !== 'data')

export interface FoundDanger {
  what: Danger
  /** The sentence in which it stands, as it was written. */
  sentence: string
}

/** What is longer is no letter of a person. */
const MOST_READ = 200_000
const MOST_OF_A_SENTENCE = 600
/** What a mail before this one said: somebody else has written it, or it was read already. */
const QUOTED = /^[ \t]*>.*$/gmu
/** "Is it normal that it burnt my hand?", "Why did it catch fire?": whoever asks so tells it. */
const TELLS = /(?<!\p{L})(?:normal\p{L}*|why|because|since|warum|wieso|weshalb|weil|kann es sein|pourquoi|parce que|por que|porque|perche|come mai|waarom|omdat|hoe kan het|dlaczego|czemu|bo|poniewaz)(?!\p{L})/iu
/** What a question can ask about without telling anything: "Is it dangerous for children?", "Which side effects does it have?" */
const CAN_BE_ASKED = /danger|hazard|unsafe|lethal|threaten|hot|sharp|gefahr|heiss|scharf|peligros|pericolos|perigos|gevaar|onveilig|niebezpieczn|heet|in brand|en feu|in fiamme|en llamas|em chamas|on fire|side.?effect|nebenwirk|bijwerk|secondaire|secundario|collateral|colatera|ubocz|niepozadan|allerg|alerg|uczulen/iu
/** "Where do I report that the toy is dangerous?" tells it. */
const WHERE = /^[¿\s]*(?:who|where|what|wer|wen|wo|was|qui|ou|que|quien|donde|a quien|cosa|che cosa|chi|dove|a chi|wat|wie moet|waar|o que|quem|onde|a quem|co|kto|gdzie|komu)(?!\p{L})/iu
const IN_A_STORY = /(?<!\p{L})(?:films?|movies?|episodes?|novels?|peliculas?|filmen?|folge|scene|video ?games?)(?!\p{L})/iu

/** `sentence`: as these words need it. */
function dangersOf(sentence: string, { near, finds, surely, not, no, almost, only, asks, ifSo }: WordsOfDanger): Danger[] {
  if (!near.test(sentence)) return []
  const found = new Set<Danger>()
  const isAsked = /[?？]["'”’»)]*$/u.test(sentence) && asks.test(sentence) && !TELLS.test(sentence)
  const isOnlyAsked = (match: RegExpExecArray): boolean => isAsked && (ifSo.test(sentence.slice(0, match.index)) || (CAN_BE_ASKED.test(match[0]) && !WHERE.test(sentence)))
  for (const one of surely) {
    const match = one.exec(sentence)
    if (match && !isOnlyAsked(match)) found.add('could')
  }
  for (const what of OF_A_THING) {
    if (not[what]?.some((one) => one.test(sentence))) continue
    for (const one of finds[what]) {
      const match = one.exec(sentence)
      if (!match || no.test(match[0]) || (what !== 'could' && almost.test(match[0])) || only.test(sentence.slice(Math.max(0, match.index - 120), match.index)) || (what !== 'gas' && isOnlyAsked(match))) continue
      found.add(what)
      break
    }
  }
  return [...found]
}

/** What was said of a danger, each kind once with the first sentence in which it stands, in the order of the letter. */
export function dangersIn(text: string): FoundDanger[] {
  const read = startOf(text, MOST_READ).replace(QUOTED, '')
  const found = new Map<Danger, string>()
  for (const { start, end } of sentencesOf(read)) {
    const sentence = read.slice(start, end).replace(/\s+/gu, ' ').trim()
    if (sentence === '') continue
    const plain = withoutAccents(sentence)
    if (IN_A_STORY.test(plain)) continue
    for (const one of LANGUAGES_OF_DANGER) for (const what of dangersOf(one.read(plain), one)) if (!found.has(what)) found.set(what, cut(sentence))
    if (!found.has('data') && saysDataIsElsewhere(plain, TELLS)) found.set('data', cut(sentence))
  }
  return [...found].map(([what, sentence]) => ({ what, sentence }))
}

const cut = (sentence: string): string => (sentence.length <= MOST_OF_A_SENTENCE ? sentence : `${sentence.slice(0, MOST_OF_A_SENTENCE - 2).toWellFormed()} …`)
