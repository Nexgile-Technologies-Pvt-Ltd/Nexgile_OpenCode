/**
 * A sign that a model has changed (GRD-6). It gets `[person 1 kfzqt]` and writes `[Person 1]`, `{person_1_kfzqt}` or `【person 1 kfzqt】`. Where the talk has
 * exactly this sign, nothing else can be meant, and its value can be put back. With letters of another talk it stays what it is.
 */
import type { ContentKind } from '../contracts/index.ts'
import { LABELS, signOf, signsIn, withShown } from '../content-checks/signs.ts'
import { HAS_SPELLINGS, numberOfPerson } from '../content-checks/persons.ts'

const KIND_OF = new Map((Object.keys(LABELS) as ContentKind[]).map((kind) => [LABELS[kind], kind]))
const LIKE = new RegExp(String.raw`\\?[\[{【〔<]{1,2}\s{0,3}(${[...KIND_OF.keys()].join('|')})[\s_:#-]{0,3}(\d{1,6})(?:\.(\d{1,3}))?(?:[\s_,:-]{1,3}([a-z]{5}))?(?:[\s_,:-]{1,3}([^[\]{}【】〔〕<>\\\n]{1,60}?))?\s{0,3}\\?[\]}】〕>]{1,2}`, 'giu')

/** `known`: the signs of the talk. */
export function mendSigns(text: string, known: ReadonlySet<string>): string {
  if (known.size === 0) return text
  const tag = tagOf(known)
  return text.replace(LIKE, (written, label: string, number: string, spelling: string | undefined, letters: string | undefined, shown: string | undefined) => {
    // as it should be, also in capitals or with a backslash before its brackets
    if (signsIn(written).length > 0 || (letters !== undefined && letters.toLowerCase() !== tag)) return written
    const kind = KIND_OF.get(label.toLowerCase())!
    // what a model may read of a day stands behind its sign alone
    if ((!HAS_SPELLINGS.has(kind) && spelling !== undefined) || (kind !== 'date' && shown !== undefined)) return written
    const sign = signOf(kind, HAS_SPELLINGS.has(kind) ? numberOfPerson(Number(number), Number(spelling ?? 1)) : Number(number), tag)
    return known.has(sign) ? withShown(sign, shown ?? null) : written
  })
}

/**
 * What somebody outside wrote in one of the ways that `mendSigns` understands, as the plain sign without letters that the checks take out of every text from
 * outside. Otherwise `{iban 1}` on a page would come to stand for an account of the talk as soon as a model repeats it. `kinds`: those that are hidden here.
 */
export function plainlyForeign(text: string, kinds: ReadonlySet<ContentKind>): string {
  return text.replace(LIKE, (written, label: string, number: string) => (kinds.has(KIND_OF.get(label.toLowerCase())!) ? `[${label} ${number}]` : written))
}

/** All signs of a talk have the same letters. */
const tagOf = (known: ReadonlySet<string>): string => / ([a-z]{5})\]$/.exec(known.values().next().value!)?.[1] ?? ''
