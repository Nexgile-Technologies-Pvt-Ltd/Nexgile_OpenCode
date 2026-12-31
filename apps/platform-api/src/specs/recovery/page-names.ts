/**
 * WHL-3: what the pages of a run with a tree are called (docs/specs/recovery-runs.md, "Branches"). Pure.
 *
 * Up to six branches write at the same time, so nothing about a page may depend on who comes first: its name, its title and the page that it
 * goes under are settled before anybody writes, from the tree that a person approved. A branch says which of its features a page is of, and
 * the server gives it these. So two branches never take one name, and a page can link to one that is not written yet.
 */
import { projectDocNameOf } from '@nexgile/spec-model/project-docs'
import { titleKey } from '../work-items/extract.ts'
import type { RecoveryDocumentKind } from './work-store.ts'

const DESIGN_END = '-design'
/** The name of a project's document has at most 64 characters, and the design's is longer than the page's (0606). */
export const PAGE_NAME_CHARS = 64 - DESIGN_END.length

export const designNameOf = (pageName: string): string => `${pageName}${DESIGN_END}`

export interface NamedFeature {
  id: string
  parentId: string | null
  code: string
  name: string
}

const cutName = (name: string, chars: number): string => name.slice(0, chars).replace(/-+$/, '')

/** The names of pages that nobody has: neither a page or a design of the project nor one of the run (`taken`). A name in another script gives no letters, so the code of the feature stands for it. */
export function newPageNames(features: readonly NamedFeature[], taken: ReadonlySet<string>): Map<string, string> {
  const used = new Set(taken)
  const isFree = (name: string): boolean => !used.has(name) && !used.has(designNameOf(name))
  const out = new Map<string, string>()
  for (const f of features) {
    const base = cutName(projectDocNameOf(f.name) ?? f.code.toLowerCase(), PAGE_NAME_CHARS)
    let name = base
    for (let n = 2; !isFree(name); n++) name = `${cutName(base, PAGE_NAME_CHARS - `-${n}`.length)}-${n}`
    used.add(name).add(designNameOf(name))
    out.set(f.id, name)
  }
  return out
}

/** A name with a `|` in it would end early in a table, in a link (`[[Title|other words]]`) and in the lists of a prompt. */
const withoutBars = (name: string): string => name.replace(/\s*\|\s*/g, ' / ').trim()

/** The title of each page: the name of its feature. Where two features have one name, the one below another says whose it is, since a title stands once in a run. */
export function pageTitles(tree: readonly NamedFeature[]): Map<string, string> {
  const features = tree.map((f) => ({ ...f, name: withoutBars(f.name) }))
  const byId = new Map(features.map((f) => [f.id, f]))
  const out = new Map<string, string>()
  const used = new Set<string>()
  const same = Map.groupBy(features, (f) => titleKey(f.name))
  const give = (f: NamedFeature, ...titles: string[]): void => {
    const title = titles.find((t) => !used.has(titleKey(t))) ?? `${f.name} (${f.code})`
    used.add(titleKey(title))
    out.set(f.id, title)
  }
  for (const f of features) if (same.get(titleKey(f.name))!.length === 1) give(f, f.name)
  for (const f of features) {
    if (out.has(f.id)) continue
    const parent = f.parentId === null ? undefined : byId.get(f.parentId)
    if (parent) give(f, `${f.name} (${parent.name})`)
    else give(f, f.name)
  }
  return out
}

/** A page that a branch writes, as it is settled. */
export interface OwnPage {
  featureId: string
  title: string
  name: string
}

export interface AskedPage {
  kind: RecoveryDocumentKind
  title: string
  name?: string | undefined
}

const longest = (pages: readonly OwnPage[]): OwnPage | null => pages.toSorted((a, b) => b.title.length - a.title.length)[0] ?? null

/** Which of these pages somebody means who proposes one: by its title, else by its name. A design has its feature in its title ("Returns design", "Entwurf: Rückgaben"). Null: none of them. */
export function pageMeant(own: readonly OwnPage[], asked: AskedPage): OwnPage | null {
  const title = titleKey(asked.title)
  const fromTitle = projectDocNameOf(asked.title)
  if (asked.kind === 'feature') {
    return own.find((p) => titleKey(p.title) === title) ?? own.find((p) => p.name === asked.name) ?? own.find((p) => p.name === fromTitle) ?? null
  }
  return own.find((p) => asked.name === designNameOf(p.name)) ?? longest(own.filter((p) => title.includes(titleKey(p.title)))) ?? own.find((p) => fromTitle === designNameOf(p.name)) ?? null
}
