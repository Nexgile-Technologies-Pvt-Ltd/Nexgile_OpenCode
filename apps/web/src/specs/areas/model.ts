/**
 * A role on a part of a project in the web app (SGN-7, docs/specs/areas.md), without React: the features to choose from,
 * who sees a feature because of a part, and who gains and who loses it when it moves or a spec changes other features.
 */
import type { FeatureTreeNode, SpecAreaReader, SpecAreaReaders, SpecDocumentGuestPerson, SpecProjectGuestPerson, SpecProjectPartPerson } from '@nexgile/platform-client'
import { codeOf, isHandledBySession } from '../../shell/errors'
import { childrenOf, titleMatches } from '../features/tree-model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const AREAS_FLAG = 'specs.areas'

/** A feature with where it stands in the tree. */
export interface AreaRow {
  id: string
  title: string
  level: number
  /** Under a chosen one, so it is given with it. */
  covered: boolean
  chosen: boolean
}

/** The features to choose from, in the order of the tree; with a filter the matching ones, and those that are chosen. */
export function areaRows(nodes: readonly FeatureTreeNode[], selected: readonly string[], filter: string, locale?: string): AreaRow[] {
  const children = childrenOf(nodes)
  const chosen = new Set(selected)
  const out: AreaRow[] = []
  const walk = (parent: string | null, level: number, covered: boolean) => {
    for (const node of children.get(parent) ?? []) {
      const own = chosen.has(node.id)
      if (own || titleMatches(node.title, filter, locale)) out.push({ id: node.id, title: node.title, level, covered, chosen: own })
      walk(node.id, level + 1, covered || own)
    }
  }
  walk(null, 1, false)
  return out
}

/** The choice after a feature is ticked or not: what is under a chosen feature is given with it and is not named again. */
export function toggled(nodes: readonly FeatureTreeNode[], selected: readonly string[], id: string, on: boolean): string[] {
  if (!on) return selected.filter((x) => x !== id)
  const below = new Set<string>()
  const children = childrenOf(nodes)
  const walk = (parent: string) => {
    for (const node of children.get(parent) ?? []) {
      below.add(node.id)
      walk(node.id)
    }
  }
  walk(id)
  return [...selected.filter((x) => x !== id && !below.has(x)), id]
}

/** A person who sees something because of a part, with the features they were given. */
export interface PartReader {
  userId: string
  displayName: string | null
  guestDomain: string | null
  parts: string[]
}

/** The people of several answers, each once, with every part that gives it to them. */
export function together(readers: readonly SpecAreaReader[]): PartReader[] {
  const out = new Map<string, PartReader>()
  for (const r of readers) {
    const known = out.get(r.userId)
    if (known) {
      if (!known.parts.includes(r.area.title)) known.parts.push(r.area.title)
    } else out.set(r.userId, { userId: r.userId, displayName: r.displayName, guestDomain: r.guestDomain, parts: [r.area.title] })
  }
  return [...out.values()]
}

export interface PartChange {
  /** Who sees it afterwards. */
  after: PartReader[]
  gain: PartReader[]
  lose: PartReader[]
}

export function partChange(before: readonly SpecAreaReader[], after: readonly SpecAreaReader[]): PartChange {
  const was = together(before)
  const is = together(after)
  return { after: is, gain: is.filter((p) => !was.some((q) => q.userId === p.userId)), lose: was.filter((p) => !is.some((q) => q.userId === p.userId)) }
}

const readersOf = (answer: SpecAreaReaders, id: string | null): SpecAreaReader[] => (id === null ? [] : (answer.items.find((i) => i.documentId === id)?.readers ?? []))

/**
 * What a move changes: a feature is seen by whoever has it as their part, and by whoever has one above it. So it keeps the
 * first, and gets those of its new parent for those of the old.
 */
export function moveChange(answer: SpecAreaReaders, featureId: string, parentId: string | null): PartChange {
  const before = readersOf(answer, featureId)
  return partChange(before, [...before.filter((r) => r.area.documentId === featureId), ...readersOf(answer, parentId)])
}

/** What another choice of features changes for a spec: its people are those of every feature it changes. */
export function specChange(answer: SpecAreaReaders, before: readonly string[], after: readonly string[]): PartChange {
  return partChange(before.flatMap((id) => readersOf(answer, id)), after.flatMap((id) => readersOf(answer, id)))
}

type Translate = (key: string, values?: Record<string, string | number>) => string

/** "Sam Supplier (Shipping)", or with the mail domain of a guest. */
export function readerLabel(t: Translate, person: PartReader): string {
  const name = person.displayName || t('specs.members.unnamed')
  const parts = person.parts.join(', ')
  return person.guestDomain ? t('specs.areas.readers.guest', { name, domain: person.guestDomain, parts }) : t('specs.areas.readers.person', { name, parts })
}

export interface AreasProblem extends SpecsProblem {
  /** The feature list is out of date: read it again. */
  features?: boolean
  /** Somebody else changed the same part since the form was opened. */
  isChanged?: boolean
}

/** The sentence of a refused change of a part. */
export function areasProblem(error: unknown): AreasProblem {
  if (isHandledBySession(error)) return specsProblem(error)
  const code = codeOf(error)
  if (code === 'project_member') return { key: 'specs.areas.errors.projectMember' }
  if (code === 'project_open') return { key: 'specs.areas.errors.projectOpen' }
  if (code === 'limit_reached') return { key: 'specs.areas.errors.tooMany' }
  if (code === 'validation_failed') return { key: 'specs.areas.errors.featureGone', features: true }
  if (code === 'version_conflict') return { key: 'web.settings.changedMeanwhile', isChanged: true }
  return specsProblem(error)
}

export interface PersonOfPage {
  userId: string
  displayName: string | null
  /** What tells two of one name apart (`people-order.ts`). */
  role?: string
  countsAs?: string
  addedAt?: string
  accountDeleted?: true
}

/**
 * The people of a page of `specs.members.list`: the project's members, and on the first page those with a role on a part of
 * it, who are named, mentioned and given items as well, and the guests who may open the document that was asked about. With what tells
 * two of one name apart.
 */
export function peopleAsKnown<T extends PersonOfPage>(page: {
  items: readonly T[]
  parts?: readonly SpecProjectPartPerson[]
  guests?: readonly SpecProjectGuestPerson[]
  documentGuests?: readonly SpecDocumentGuestPerson[]
}): PersonOfPage[] {
  // SGN-10: a guest with the address they come from, so that two of one name are told apart
  const outside = new Map([...(page.guests ?? []), ...(page.documentGuests ?? [])].map(({ userId, displayName, domain }) => [userId, displayName === null ? domain : `${displayName} (${domain})`]))
  const guests = [...outside].map(([userId, displayName]) => ({ userId, displayName }))
  return [...page.items, ...(page.parts ?? []), ...guests].map(({ userId, displayName, role, countsAs, addedAt, accountDeleted }: PersonOfPage) => ({
    userId, displayName,
    ...(role ? { role } : {}),
    ...(countsAs ? { countsAs } : {}),
    ...(addedAt ? { addedAt } : {}),
    ...(accountDeleted ? { accountDeleted } : {}),
  }))
}

/** The same people by their names alone. */
export const peopleOf = (page: Parameters<typeof peopleAsKnown>[0]): Array<Pick<PersonOfPage, 'userId' | 'displayName' | 'accountDeleted'>> =>
  peopleAsKnown(page).map(({ userId, displayName, accountDeleted }) => ({ userId, displayName, ...(accountDeleted ? { accountDeleted } : {}) }))
