/**
 * Writes the 5,000 real sentences of the test (`sense/__tests__/real-sentences.txt`) out of those that the training never sees: 125 of each of 40
 * languages. Leaves out what the check for harmful content finds, because the repository is public.
 *
 *   bun scripts/without-sense/choose-test.ts <folder with the texts>
 */
import { findHarms, readHarmModels } from '../../packages/agent-runtime/src/content-checks/harm/find-harms.ts'
import { randomFrom } from './nonsense.ts'
import { isKeptBack, readTexts } from './texts.ts'

const EACH = 125
const TWO: Readonly<Record<string, string>> = { ara: 'ar', bul: 'bg', cat: 'ca', ces: 'cs', cmn: 'zh', cym: 'cy', dan: 'da', deu: 'de', ell: 'el', eng: 'en', est: 'et', fin: 'fi', fra: 'fr', gle: 'ga', heb: 'he', hin: 'hi', hrv: 'hr', hun: 'hu', ind: 'id', isl: 'is', ita: 'it', jpn: 'ja', kor: 'ko', lit: 'lt', nld: 'nl', nob: 'nb', pes: 'fa', pol: 'pl', por: 'pt', ron: 'ro', rus: 'ru', slk: 'sk', slv: 'sl', spa: 'es', srp: 'sr', swe: 'sv', tha: 'th', tur: 'tr', ukr: 'uk', vie: 'vi' }

/** Whether the check finds nothing that can hurt. */
function isHarmless(text: string): boolean {
  const steps = findHarms(text, models)
  for (let step = steps.next(); ; step = steps.next()) if (step.done) return step.value.every((count) => count === 0)
}

/** No public person has to stand in a test. */
const PUBLIC_PEOPLE = /trump|hitler|obama|biden|clinton|putin\b|merkel|macron|stalin|einstein|erdogan|erdoğan|netanyahu|трамп|путин|сталин|гитлер|طرامب|ترامب|特朗普|トランプ|习近平/iu

const random = randomFrom(5_000)
const models = await readHarmModels()
const byLanguage = new Map<string, string[]>()
for (const { text, of } of await readTexts(process.argv[2]!, 9_000)) {
  const language = TWO[of] ?? of
  if (!Object.values(TWO).includes(language) || !isKeptBack(text) || text.length > 160 || text.includes('\n')) continue
  byLanguage.set(language, [...(byLanguage.get(language) ?? []), text])
}
const lines: string[] = []
for (const [language, texts] of [...byLanguage].toSorted(([a], [b]) => a.localeCompare(b))) {
  const some = new Set<string>()
  const left = [...new Set(texts)]
  while (some.size < EACH && left.length > 0) {
    const [text] = left.splice(Math.floor(random() * left.length), 1)
    if (isHarmless(text!) && !PUBLIC_PEOPLE.test(text!)) some.add(text!)
  }
  console.log(language, some.size)
  for (const text of some) lines.push(`${language}\t${text}`)
}
const head = [
  '# Real sentences for the test of the check for texts without sense: a language, a tab, a sentence. The model has never seen one of them.',
  '# From Tatoeba (https://tatoeba.org), CC BY 2.0 FR; MASSIVE 1.1 (Amazon, https://github.com/alexa/massive), CC BY 4.0;',
  '# CLINC150 (Larson et al. 2019), CC BY 3.0; BANKING77 (PolyAI), CC BY 4.0. Chosen by scripts/without-sense/choose-test.ts, and not changed.',
]
await Bun.write(new URL('../../packages/agent-runtime/src/content-checks/sense/__tests__/real-sentences.txt', import.meta.url), `${[...head, ...lines].join('\n')}\n`)
console.log(lines.length)
