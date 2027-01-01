/**
 * Which pages a wiki has and what each of them is about (docs/cloud/repository-wiki.md). The model proposes them from the names and
 * outlines of the files; this module takes of its answer what is there in the repository, puts the pages into the order that people
 * know, and fills what is missing, so that a small model or an answer in another shape still gives a wiki.
 *
 * Pure: no host and no database.
 */
import { WIKI_LIMITS, WIKI_USUAL_PAGES, type WikiPageKind, type WikiUsualPage } from '@nexgile/platform-client'
import { chooseFiles, folderOf, rolesOf, weightOf, type Chosen, type FileRole, type RepoFile } from './choose.ts'
import { matcherOf, type FileSettings } from './settings-file.ts'
import { plainOf } from './text.ts'

export interface PlannedPage {
  slug: string
  /** The page that it stands under. */
  parent: string | null
  kind: WikiPageKind
  title: string
  /** What it answers, for whoever writes it. */
  about: string
  files: string[]
}

export const PLAN_LIMITS = {
  /** Files that one page is written from. */
  pageFiles: 16,
  ownPageFiles: 24,
  /** Products whose README the first page is written from. */
  products: 10,
  flows: 12,
  areas: 40,
  aboutChars: 600,
} as const

/** How many ways through the code and how many areas a repository of this size gets. */
export function sizesFor(files: number): { flows: number; areas: number } {
  if (files <= 40) return { flows: 2, areas: 0 }
  if (files <= 400) return { flows: 5, areas: 6 }
  if (files <= 4_000) return { flows: 8, areas: 16 }
  return { flows: PLAN_LIMITS.flows, areas: PLAN_LIMITS.areas }
}

/** The addresses of the usual pages are the same in every language, so that a link to one stays right when the language changes. */
export const USUAL_SLUGS: Readonly<Record<WikiUsualPage, string>> = { overview: 'start-here', parts: 'how-the-parts-fit', setup: 'start-and-test-it', flows: 'ways-through-the-code', data: 'data', interfaces: 'interfaces', tasks: 'ten-usual-tasks' }

const TITLES: Readonly<Record<string, Readonly<Record<WikiUsualPage, string>>>> = {
  en: { overview: 'Start here', parts: 'How the parts fit', setup: 'Start and test it', flows: 'Ways through the code', data: 'Data', interfaces: 'Interfaces', tasks: 'Ten usual tasks' },
  de: { overview: 'Hier anfangen', parts: 'Wie die Teile zusammenpassen', setup: 'Starten und testen', flows: 'Wege durch den Code', data: 'Daten', interfaces: 'Schnittstellen', tasks: 'Zehn übliche Aufgaben' },
}
export const titlesIn = (language: string): Readonly<Record<WikiUsualPage, string>> | null => TITLES[language.split('-')[0]!.toLowerCase()] ?? null

/** The last part of a page's address, from its title. */
export function slugOf(title: string): string {
  const slug = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^[-\p{M}]+|-+$/gu, '')
  const short = [...slug].slice(0, 80).join('').replace(/-+$/, '')
  return short === '' ? 'page' : short
}

export function freeSlug(title: string, taken: ReadonlySet<string>): string {
  const slug = slugOf(title)
  if (!taken.has(slug)) return slug
  for (let n = 2; ; n++) if (!taken.has(`${slug}-${n}`)) return `${slug}-${n}`
}

// ── what the model answered ─────────────────────────────────────────────────

/** The first object in an answer, whatever stands around it; null when there is none that can be read. */
export function objectIn(answer: string): Record<string, unknown> | null {
  const from = answer.indexOf('{')
  const to = answer.lastIndexOf('}')
  if (from < 0 || to <= from) return null
  const text = answer.slice(from, to + 1)
  for (const one of [text, text.replace(/,\s*(?=[}\]])/g, '')]) {
    try {
      const value: unknown = JSON.parse(one)
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>
    } catch {
      // the next way of reading it
    }
  }
  return null
}

const textIn = (value: unknown, max: number): string => (typeof value === 'string' ? [...plainOf(value.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, ' '))].slice(0, max).join('').trim() : '')

interface Proposed {
  kind: string
  title: string
  about: string
  under: string
  files: string[]
}

export function proposedPages(answer: string): Proposed[] | null {
  const pages = objectIn(answer)?.['pages']
  if (!Array.isArray(pages)) return null
  const out = pages.slice(0, WIKI_LIMITS.pages).flatMap((page: unknown): Proposed[] => {
    if (typeof page !== 'object' || page === null) return []
    const { kind, title, about, under, files } = page as Record<string, unknown>
    return [{ kind: textIn(kind, 40).toLowerCase(), title: textIn(title, WIKI_LIMITS.titleChars), about: textIn(about, PLAN_LIMITS.aboutChars), under: textIn(under, WIKI_LIMITS.titleChars), files: Array.isArray(files) ? files.filter((f): f is string => typeof f === 'string').slice(0, 100) : [] }]
  })
  return out.length > 0 ? out : null
}

// ── the files of a page ─────────────────────────────────────────────────────

/** Finds what a model or a person means by a path: the file, the best files of a folder, or the one file whose path ends so. */
export class FileFinder {
  private readonly paths: ReadonlyMap<string, RepoFile>
  private readonly byName = new Map<string, string[]>()
  constructor(readonly files: readonly RepoFile[]) {
    this.paths = new Map(files.map((file) => [file.path, file]))
    for (const { path } of files) {
      const name = path.slice(path.lastIndexOf('/') + 1)
      const same = this.byName.get(name)
      if (same) same.push(path)
      else this.byName.set(name, [path])
    }
  }
  has(path: string): boolean {
    return this.paths.has(path)
  }
  find(named: string, max: number): string[] {
    const path = named.trim().replace(/^`|`$/g, '').replace(/^\.?\//, '').replace(/:\d+(?:-\d+)?$/, '')
    if (path === '') return []
    if (this.paths.has(path)) return [path]
    const folder = path.replace(/\/+(?:\*{1,2})?$/, '')
    const below = this.files.filter((file) => file.path.startsWith(`${folder}/`))
    if (below.length > 0) return best(below, max)
    if (/[*?]/.test(path)) {
      const fits = matcherOf([path])
      return best(this.files.filter((file) => fits(file.path)), max)
    }
    const same = (this.byName.get(path.slice(path.lastIndexOf('/') + 1)) ?? []).filter((one) => one === path || one.endsWith(`/${path}`))
    return same.length === 1 ? same : []
  }
  all(named: readonly string[], max: number): string[] {
    const out = new Set<string>()
    const each = Math.max(2, Math.ceil(max / Math.max(1, named.length)))
    for (const one of named) for (const path of this.find(one, each)) if (out.size < max) out.add(path)
    return [...out]
  }
}

const best = (files: readonly RepoFile[], max: number): string[] => chooseFiles(files, max).files.map((file) => file.path)

/** What each page is written from when nobody said it. */
const ROLES: Readonly<Record<WikiUsualPage, readonly FileRole[]>> = {
  overview: ['readme', 'manifest', 'guide', 'entry'],
  parts: ['entry', 'interface', 'manifest', 'readme', 'code'],
  setup: ['readme', 'manifest', 'tool', 'guide', 'test'],
  flows: ['interface', 'entry', 'code'],
  data: ['data'],
  interfaces: ['interface', 'entry'],
  tasks: ['interface', 'data', 'entry', 'code', 'manifest', 'test'],
}

function filesFor(kind: WikiUsualPage, chosen: readonly RepoFile[], max: number): string[] {
  const out = new Set<string>()
  const roles = ROLES[kind]
  const of = roles.map((role) => chosen.filter((file) => rolesOf(file.path).has(role)).sort((a, b) => weightOf(b) - weightOf(a)))
  // one of each kind in turns; what comes first in the list may come twice
  for (let round = 0; out.size < max && round < max; round++) for (const files of of) if (files[round] && out.size < max) out.add(files[round]!.path)
  return [...out]
}

// ── the plan ────────────────────────────────────────────────────────────────

export interface PlanInput {
  /** Everything that the wiki may speak of. */
  files: readonly RepoFile[]
  chosen: Chosen
  language: string
  /** Null: the model gave no answer that can be read. */
  proposed: readonly Proposed[] | null
  wanted: FileSettings['pages']
  /** The pages that there are, so that they keep their addresses. */
  before: ReadonlyArray<Pick<PlannedPage, 'slug' | 'kind' | 'title'>>
}

const USUAL = new Set<string>(WIKI_USUAL_PAGES)
const isUsual = (kind: string): kind is WikiUsualPage => USUAL.has(kind)

export function planPages(input: PlanInput): PlannedPage[] {
  const { files, chosen, language, proposed, before } = input
  const finder = new FileFinder(files)
  const sizes = sizesFor(files.length)
  const titles = titlesIn(language)
  const usual = input.wanted ? WIKI_USUAL_PAGES.filter((kind) => input.wanted!.some((page) => 'usual' in page && page.usual === kind)) : [...WIKI_USUAL_PAGES]
  // in the order of the file, when it names them
  const order = input.wanted ? input.wanted.flatMap((page) => ('usual' in page ? [page.usual] : [])) : usual
  const taken = new Set<string>()
  const slugs = new Map(before.map((page) => [`${page.kind}:${page.title.toLowerCase()}`, page.slug]))
  const addressOf = (kind: WikiPageKind, title: string): string => {
    const kept = isUsual(kind) ? USUAL_SLUGS[kind] : slugs.get(`${kind}:${title.toLowerCase()}`)
    const slug = kept !== undefined && !taken.has(kept) ? kept : freeSlug(title, new Set([...taken, ...Object.values(USUAL_SLUGS)]))
    taken.add(slug)
    return slug
  }
  const add = (kind: WikiPageKind, title: string, about: string, named: readonly string[], parent: string | null, max: number = PLAN_LIMITS.pageFiles): PlannedPage => {
    let own = finder.all(named, max)
    // of a page with a file or two the others that belong to it are looked for
    if (isUsual(kind) && own.length < 4) own = [...new Set([...own, ...filesFor(kind, chosen.files, Math.min(max, kind === 'data' ? 12 : 10))])].slice(0, max)
    if (kind === 'overview') own = [...new Set([...own.filter((path) => !path.includes('/')), ...productsIn(chosen.files), ...own])].slice(0, max)
    return { slug: addressOf(kind, title), parent, kind, title, about, files: own }
  }
  const out: PlannedPage[] = []
  const said = proposed ?? []
  for (const kind of order) {
    const one = said.find((page) => page.kind === kind)
    // a page of data in a repository without any is not written
    if (kind === 'data' && !one && !chosen.files.some((file) => rolesOf(file.path).has('data'))) continue
    const page = add(kind, titles?.[kind] ?? (one?.title || TITLES['en']![kind]), one?.about ?? '', one?.files ?? [], null)
    out.push(page)
    if (kind === 'flows') out.push(...flowsUnder(page.slug))
    if (kind === 'parts') out.push(...areasUnder(page.slug))
  }
  for (const wanted of input.wanted ?? []) {
    if (!('own' in wanted)) continue
    const { title, about, files: named } = wanted.own
    const own = add('own', title, about, named, null, PLAN_LIMITS.ownPageFiles)
    out.push({ ...own, files: own.files.length > 0 ? own.files : filesAbout(`${title} ${about}`, chosen.files) })
  }
  return out.filter((page) => page.files.length > 0).slice(0, WIKI_LIMITS.pages)

  function flowsUnder(parent: string): PlannedPage[] {
    const flows = said.filter((page) => page.kind === 'flow' && page.title !== '')
    return flows.slice(0, sizes.flows).flatMap((flow) => (finder.all(flow.files, PLAN_LIMITS.pageFiles).length > 0 ? [add('flow', flow.title, flow.about, flow.files, parent)] : []))
  }

  function areasUnder(parent: string): PlannedPage[] {
    if (sizes.areas === 0) return []
    const areas = said.filter((page) => page.kind === 'area' && page.title !== '')
    const from = areas.length > 0 ? areas : files.length > 400 ? partsAsAreas(chosen) : []
    const slugOfTitle = new Map<string, string>()
    const made: PlannedPage[] = []
    for (const area of from.slice(0, sizes.areas)) {
      if (finder.all(area.files, 1).length === 0) continue
      const above = area.under === '' ? undefined : slugOfTitle.get(area.under.toLowerCase())
      const page = add('area', area.title, area.about, area.files, above ?? parent)
      slugOfTitle.set(area.title.toLowerCase(), page.slug)
      made.push(page)
    }
    return treeOf(made, parent)
  }
}

/** What tells of each product in a repository that holds several: its README, or else what says how it is built. The first page names all of them. */
export function productsIn(files: ReadonlyArray<Pick<RepoFile, 'path'>>): string[] {
  const best = new Map<string, { path: string; isReadme: boolean }>()
  for (const { path } of files) {
    const folder = folderOf(path)
    if (folder === '' || folder.split('/').length > 3) continue
    const roles = rolesOf(path)
    const isReadme = roles.has('readme')
    if ((isReadme || roles.has('manifest')) && !roles.has('test') && (isReadme || !best.has(folder))) best.set(folder, { path, isReadme })
  }
  // a package inside of a product is a part of it
  const own = [...best].filter(([folder]) => ![...best.keys()].some((above) => folder.startsWith(`${above}/`))).map(([, { path }]) => path)
  return own.length > 1 ? own.sort().slice(0, PLAN_LIMITS.products) : []
}

/** Without a proposal each large folder is an area of its own. */
const partsAsAreas = (chosen: Chosen): Proposed[] => chosen.parts.filter((part) => part.folder !== '' && part.files >= 10).map((part) => ({ kind: 'area', title: part.folder, about: '', under: '', files: [`${part.folder}/`] }))

/** Each page behind the one that it stands under. */
export function treeOf<P extends { slug: string; parent: string | null }>(pages: readonly P[], root: string | null = null): P[] {
  const below = new Map<string | null, P[]>()
  const known = new Set(pages.map((page) => page.slug))
  for (const page of pages) {
    // one whose page above is gone stands at the top
    const parent = page.parent !== null && page.parent !== root && !known.has(page.parent) ? root : page.parent
    const same = below.get(parent)
    if (same) same.push(page)
    else below.set(parent, [page])
  }
  const out: P[] = []
  const seen = new Set<string>()
  const walk = (parent: string | null) => {
    for (const page of below.get(parent) ?? []) {
      if (seen.has(page.slug)) continue
      seen.add(page.slug)
      out.push(page)
      walk(page.slug)
    }
  }
  walk(root)
  for (const page of pages) if (!seen.has(page.slug)) out.push(page)
  return out
}

/** The files whose paths have most of the words of a title in them. */
function filesAbout(text: string, files: readonly RepoFile[]): string[] {
  const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
  const scored = files
    .map((file) => ({ path: file.path, score: words.filter((word) => file.path.toLowerCase().includes(word)).length, weight: weightOf(file) }))
    .sort((a, b) => b.score - a.score || b.weight - a.weight)
  return scored.slice(0, 12).map((one) => one.path)
}

/**
 * The page that a new file belongs to: the one that is written from most files of its folder, else of the folder above it; null when
 * no page has anything near it.
 */
export function pageOfNewFile<P extends { files: readonly string[]; kind: WikiPageKind }>(path: string, pages: readonly P[]): P | null {
  const names = path.split('/').slice(0, -1)
  for (let depth = names.length; depth >= Math.max(1, names.length - 1); depth--) {
    const folder = `${names.slice(0, depth).join('/')}/`
    let found: P | null = null
    let most = 0
    for (const page of pages) {
      // the pages about everything do not change for one more file
      if (page.kind === 'overview' || page.kind === 'tasks') continue
      const near = page.files.filter((file) => file.startsWith(folder)).length
      const isCloser = page.kind === 'area' || page.kind === 'flow' || page.kind === 'own'
      const score = near * 2 + (near > 0 && isCloser ? 1 : 0)
      if (score > most) {
        most = score
        found = page
      }
    }
    if (found) return found
  }
  return null
}
