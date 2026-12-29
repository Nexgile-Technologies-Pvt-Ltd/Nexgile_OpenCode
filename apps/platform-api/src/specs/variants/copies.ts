/**
 * A copy of a document for one variant brought together with the common text (SCP-10): what differs, and for the
 * differences somebody chose, suggestions in the common document (`@nexgile/spec-model/variant-copies` compares,
 * `@nexgile/spec-editor/variant-copies` writes). Nothing is changed before a person accepts, and the copy stays as it is.
 *
 * A suggestion's id is made of the document, the variant and the difference. So a difference whose suggestion waits is
 * not suggested twice, and one that a person rejected is not suggested again.
 */
import { togetherInCopy, writeCopyDifferences } from '@nexgile/spec-editor/variant-copies'
import { variantRules, type VariantRules } from '@nexgile/spec-editor/variant-lines'
import { documentLanguage } from '@nexgile/spec-model/ears-languages'
import { compareCopies, type CopyComparison, type CopyDifference } from '@nexgile/spec-model/variant-copies'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { freeSuggestionId } from '../made-suggestion-ids.ts'
import { createWrittenSuggestion, type MadeSuggestion, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'

export interface CopyOfVariant {
  variants: ProjectVariants
  /** One variant of the project. */
  code: string
  kind: string
  /** The copy's text. */
  copy: string
  /** Names for the values, by the id of the difference. */
  names?: ReadonlyMap<string, readonly string[]>
}

const languageOf = (markdown: string) => documentLanguage(markdown, markdown.split('\n')).language

export const copyDifferences = (markdown: string, { copy, kind, variants, code, names }: CopyOfVariant): CopyComparison =>
  compareCopies(markdown, copy, kind, variants, code, { language: languageOf(markdown), ...(names ? { names } : {}) })!

/** Why a difference was not suggested. `gone`: the texts have changed; `no_mark`: no mark can say it; `blocked`: another suggestion waits at the same place. */
export type NotSuggested = 'gone' | 'no_mark' | 'blocked' | 'waiting' | 'rejected'

export interface SuggestedDifferences {
  made: Array<{ suggestion: MadeSuggestion['row']; differences: CopyDifference[] }>
  not: Array<{ difference: string; why: NotSuggested }>
}

/** The differences that one suggestion says: the one with the id `first`, with those of `left` that must go with it. */
export function copyGroup(rules: VariantRules, input: CopyOfVariant, first: string, left: ReadonlySet<string>): CopyDifference[] | NotSuggested {
  const found = copyDifferences(rules.markdown, input).differences
  const mine = found.find((d) => d.id === first)
  if (!mine) return 'gone'
  if (mine.kind === 'other') return 'no_mark'
  return togetherInCopy(rules, found.filter((d) => left.has(d.id) && d.kind !== 'other')).find((g) => g.includes(mine))!
}

/**
 * Suggests the differences with these ids, each as one suggestion; criteria of one list that has marks already are one
 * together. `write` runs each write (the limits of an agent's answer).
 */
export async function suggestDifferences(
  env: SuggestionsEnv,
  actor: SuggestionActor & { userId: string },
  orgId: string,
  documentId: string,
  input: CopyOfVariant & { wanted: readonly string[]; note: string },
  write: (run: () => ReturnType<typeof createWrittenSuggestion>) => ReturnType<typeof createWrittenSuggestion>,
): Promise<SuggestedDifferences> {
  const out: SuggestedDifferences = { made: [], not: [] }
  const left = new Set(input.wanted)
  const not = (difference: string, why: NotSuggested) => {
    left.delete(difference)
    out.not.push({ difference, why })
  }
  while (left.size > 0) {
    const [first = ''] = left
    const free = await freeSuggestionId(env.db, { orgId, userId: actor.userId }, ['spec-variant-copy', documentId, input.code, first])
    if (typeof free === 'string') {
      not(first, free)
      continue
    }
    let group: CopyDifference[] = []
    // nothing is asked to write when the same press at the same moment has written it
    let why: NotSuggested = 'waiting'
    const made = await write(() =>
      createWrittenSuggestion(env, actor, orgId, documentId, {
        id: free.id,
        note: input.note,
        write: () => (tr, suggestion, kind) => {
          const rules = variantRules(tr.doc, kind)
          why = 'gone'
          if (!rules) return false
          const found = copyGroup(rules, input, first, left)
          why = typeof found === 'string' ? found : 'blocked'
          if (typeof found === 'string') return false
          group = found
          return writeCopyDifferences(tr, kind, rules, group, { language: languageOf(rules.markdown), suggestion })
        },
      }),
    )
    if ('skipped' in made) not(first, why)
    else {
      for (const d of group) left.delete(d.id)
      out.made.push({ suggestion: made.row, differences: group })
    }
  }
  return out
}
