/** The rules of a project about what its agents speak (GRD-5), between its files and the cards of the page. Without React. */
import { useCallback, useMemo, useState } from 'react'
import type { Command } from '@nexgile/agent-spec/edit'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import type { StudioRuleTry } from '@nexgile/platform-client'
import type { FitChange, FitRules } from '../../content-rules/fit-rules'
import { type Changed, runAll } from '../../own-tables/asking'
import { isGroup, isText, isTyped, keepUnsent, unsentOf } from '../../unsent'

const HEAD = 'agent-package.yaml'

export const ownRulesOf = ({ manifest }: Pick<PackageModel, 'manifest'>): FitRules => ({ onlyTopics: manifest?.content_rules?.only_topics ?? null, sense: manifest?.content_rules?.sense ?? null })
/** As the server takes what nobody has saved yet. */
export const unsavedOf = ({ onlyTopics, sense }: FitRules): NonNullable<StudioRuleTry['unsaved']> => ({ only_topics: onlyTopics, sense })

/** Everything else in the head of the package stays as somebody wrote it, with its comments. */
export function withOwnRules(files: PackageFiles, model: Pick<PackageModel, 'manifest'>, { onlyTopics, sense }: FitRules): Changed {
  const { only_topics: _, sense: __, ...others } = model.manifest?.content_rules ?? {}
  const set = (path: string[], value: unknown): Command => ({ do: 'setField', file: HEAD, path, ...(value !== undefined && value !== null && { value: value as Json }) })
  // `content_rules` without a rule is a mistake
  if (onlyTopics === null && sense === null && Object.keys(others).length === 0) return runAll(files, model.manifest?.content_rules === undefined ? [] : [set(['content_rules'], undefined)])
  const was = ownRulesOf(model)
  return runAll(files, [
    ...(isSame(was.onlyTopics, onlyTopics) ? [] : [set(['content_rules', 'only_topics'], onlyTopics)]),
    ...(isSame(was.sense, sense) ? [] : [set(['content_rules', 'sense'], sense)]),
  ])
}

const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted) : isGroup(value) ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, sorted(one)])) : value)
const textOf = (value: unknown): string => JSON.stringify(sorted(value))
export const isSame = (a: unknown, b: unknown): boolean => textOf(a) === textOf(b)

/** What the person has changed and not saved. `was`: what the project said when they began. */
export interface Mine { was: FitRules; is: FitRules }
const PARTS = ['onlyTopics', 'sense'] as const
const isSaid = (value: unknown): boolean => value === undefined || isText(value) || isTyped(value)
const isTopic = (value: unknown): boolean => isGroup(value) && isText(value.name) && isText(value.about) && (value.examples === undefined || (Array.isArray(value.examples) && value.examples.every(isText)))
/** A tab that is open since before an update may have kept them in another form, and a page that stops on it would stop each time. */
const isRules = (kept: unknown): kept is FitRules =>
  isGroup(kept) && PARTS.every((part) => kept[part] === null || (isGroup(kept[part]) && isSaid(kept[part].says))) && (kept.onlyTopics === null || (isGroup(kept.onlyTopics) && Array.isArray(kept.onlyTopics.topics) && kept.onlyTopics.topics.every(isTopic)))
export const isMine = (kept: unknown): kept is Mine => isGroup(kept) && isRules(kept.was) && isRules(kept.is)

/** The rules that count for the person: theirs where they changed something, and what the project says now everywhere else. `isMoved`: somebody else changed the same part to something else. */
export function together(mine: Mine | null, saved: FitRules): { rules: FitRules; isChanged: boolean; isMoved: boolean } {
  if (!mine) return { rules: saved, isChanged: false, isMoved: false }
  const own = PARTS.filter((part) => !isSame(mine.is[part], mine.was[part]) && !isSame(mine.is[part], saved[part]))
  const of = <Part extends (typeof PARTS)[number]>(part: Part): FitRules[Part] => (own.includes(part) ? mine.is[part] : saved[part])
  return { rules: { onlyTopics: of('onlyTopics'), sense: of('sense') }, isChanged: own.length > 0, isMoved: own.some((part) => !isSame(mine.was[part], saved[part])) }
}

export interface OwnRules extends ReturnType<typeof together> {
  change(change: FitChange): void
  takeBack(): void
}
/** It stays in the tab, so that a reload and a new sign-in take nothing away. */
export function useOwnRules(place: string, saved: FitRules): OwnRules {
  const [mine, setMine] = useState<Mine | null>(() => unsentOf(place, isMine))
  const now = useMemo(() => together(mine, saved), [mine, saved])
  const change = useCallback((change: FitChange) => setMine((last) => {
    const before = together(last, saved)
    const is = change(before.rules)
    // A part that the person has not touched begins with what the project says now
    const was = { onlyTopics: last && !isSame(last.is.onlyTopics, last.was.onlyTopics) ? last.was.onlyTopics : saved.onlyTopics, sense: last && !isSame(last.is.sense, last.was.sense) ? last.was.sense : saved.sense }
    const next = isSame(is, saved) ? null : { was, is }
    keepUnsent(place, next)
    return next
  }), [place, saved])
  const takeBack = useCallback(() => { keepUnsent(place, null); setMine(null) }, [place])
  return { ...now, change, takeBack }
}
