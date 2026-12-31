/** The page "Personal data that is found" without React (GRD-7): which kinds it lists, and how one switch goes into a version. */
import { CONTENT_PLACES, type ContentShape, HIDDEN_DATES, HIDDEN_LINKS, type HiddenAs, WHOLLY_HIDDEN } from '@nexgile/agent-spec/content'
import { type Change, KIND_CHOICES, KINDS, type Rules, rulesOfKind, withContent, withKinds } from './rules'

/** Those that say little alone, and lead to a person beside others: a day, a town and a job. */
export const SMALL_KINDS = ['date', 'time', 'age', 'town', 'country', 'region', 'organisation', 'job', 'ip_address', 'location', 'link', 'device_number', 'tax_id'] as const satisfies readonly ContentShape[]
const isSmall = (kind: ContentShape): boolean => (SMALL_KINDS as readonly string[]).includes(kind)
/** Those that name somebody by themselves. */
export const WHOLE_KINDS: readonly ContentShape[] = KINDS.filter((kind) => !isSmall(kind))

/** The version says something about the kind in at least one place. */
export const isOn = (rules: Rules, kind: ContentShape): boolean => CONTENT_PLACES.some((place) => rulesOfKind(rules, kind)[place] !== 'let_through')
export const isHidden = (rules: Rules, kind: ContentShape): boolean => CONTENT_PLACES.some((place) => rulesOfKind(rules, kind)[place] === 'hide')

/** Of these a model can still read a part. */
export type PartlyHidden = keyof HiddenAs
export const isPartlyHidden = (kind: ContentShape): kind is PartlyHidden => kind === 'date' || kind === 'link'
export const HIDDEN_CHOICES = { date: HIDDEN_DATES, link: HIDDEN_LINKS } as const
export const hiddenAsOf = <Kind extends PartlyHidden>({ content }: Rules, kind: Kind): HiddenAs[Kind] => {
  const said: Partial<HiddenAs> = content?.hiddenAs ?? {}
  return said[kind] ?? (WHOLLY_HIDDEN as HiddenAs)[kind]
}
export const withHiddenAs = (kind: PartlyHidden, as: HiddenAs[PartlyHidden] | null): Change => (rules) => {
  const { [kind]: _, ...others } = rules.content?.hiddenAs ?? {}
  const next = as === null ? others : { ...others, [kind]: as }
  return withContent(rules, { hiddenAs: Object.keys(next).length === 0 ? undefined : next })
}

/** On: a model reads a sign in its place, and the systems of the company get the true value. Off: nothing is said about the kind, nor how it is hidden. */
export const withKind = (kind: ContentShape, on: boolean): Change => (rules) => {
  const next = withKinds(new Map([[kind, on ? KIND_CHOICES.models : KIND_CHOICES.let_through]]))(rules)
  return on || !isPartlyHidden(kind) ? next : withHiddenAs(kind, null)(next)
}
