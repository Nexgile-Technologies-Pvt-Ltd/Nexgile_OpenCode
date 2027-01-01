/**
 * WHL-1: what the agent is told that writes one branch of the tree of a run (docs/specs/recovery-runs.md, "Branches"). The
 * features are settled: a person approved the tree, so an answer neither looks for features nor gives them other names. It
 * gets the ones beside its own as well, so that a page links to another one in place of describing it again.
 *
 * WHL-3: it is also told what is left of each page (an answer before it may have written some), which pages beside its own can be read
 * already, and the titles of all pages, since it names a page and never writes an address (page-links.ts).
 *
 * Names, sentences and places come from an agent, from files and from people: they are data, in tags. Pure.
 */
import { escapeUntrustedData } from '@nexgile/spec-model/agent-jobs'
import type { ProductDifference, ProductFeature, ProductPlace } from '@nexgile/spec-model/product-tree'
import type { AreaBranch } from './store.ts'
import { fitting, oneLine } from './prompt.ts'

/** Characters of the features that a branch writes, and of the ones beside it. */
const FEATURES_CHARS = 60_000
const NEIGHBOURS_CHARS = 20_000
/** Of the titles of all pages. */
const TITLES_CHARS = 20_000
/** Places of one feature that its lines name, the largest first. */
const PLACES = 40

/** What is left of the page of a feature, or of its design: all of it, the titles that were planned and not written, or nothing. `later`: another answer writes it (DGN-3). */
export type PageLeft = 'all' | 'nothing' | 'later' | { missing: readonly string[] }
/** What a branch has to know of the page of a feature of the tree. */
export interface PromptPage {
  title: string
  /** Somebody can read it: the project has it, or a branch of the run wrote it. */
  isThere: boolean
  page: PageLeft
  design: PageLeft
}

export interface BranchFeature {
  title: string
  /** The letters in the ids of its rules. */
  code: string
  /** What a person does with it. */
  sentence: string
  /** The one it stands under, by its title; null: it is a large feature of the product. */
  under: string | null
  /** Its places in the repository of the area, and in others (`<repository>//<path>`). `reads`: written down by another feature. */
  places: Array<{ path: string; files: number; reads: boolean }>
  sources: string[]
  differs: string[]
  page: PageLeft
  design: PageLeft
}
export interface BranchNeighbour {
  title: string
  sentence: string
  isThere: boolean
}
export interface BranchPrompt {
  features: BranchFeature[]
  neighbours: BranchNeighbour[]
  /** The titles of all other pages of the tree. */
  titles: string[]
}

const DIFFERS: Record<ProductDifference['kind'], string> = { differs: 'the code does something else than a document says', contradicts: 'two sources say the opposite', missing: 'nothing says what should be', unclear: 'it can be read in two ways', written_twice: 'it is written in two places' }

/** The branch with the words of its features. `rows`: the tree; `own`: the repository of the branch; `pages`: the pages of the tree by their features. */
export function branchPrompt(branch: Pick<AreaBranch, 'features' | 'neighbours'>, rows: readonly ProductFeature[], own: string | null, pages: ReadonlyMap<string, PromptPage>): BranchPrompt {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const here = (ids: readonly string[]): ProductFeature[] => ids.flatMap((id) => byId.get(id) ?? [])
  const named = (p: ProductPlace): string => (p.repositoryId === own ? p.path : `${p.repository}//${p.path}`)
  const titleOf = (r: ProductFeature): string => pages.get(r.id)?.title ?? r.name
  const mentioned = new Set([...branch.features, ...branch.neighbours])
  return {
    features: here(branch.features).map((r) => ({
      title: titleOf(r),
      code: r.code,
      sentence: r.sentence,
      under: r.parentId === null || !byId.has(r.parentId) ? null : titleOf(byId.get(r.parentId)!),
      places: r.places.toSorted((a, b) => Number(a.alsoRead ?? false) - Number(b.alsoRead ?? false) || b.files - a.files).map((p) => ({ path: named(p), files: p.files, reads: p.alsoRead === true })),
      sources: r.sources.map((s) => s.title),
      differs: r.differences.map((d) => `${DIFFERS[d.kind]}: ${d.text}`),
      page: pages.get(r.id)?.page ?? 'all',
      design: pages.get(r.id)?.design ?? 'all',
    })),
    neighbours: here(branch.neighbours).map((r) => ({ title: titleOf(r), sentence: r.sentence, isThere: pages.get(r.id)?.isThere ?? false })),
    titles: rows.filter((r) => !mentioned.has(r.id)).map(titleOf),
  }
}

/** How an answer goes on with a page that another one began: by the titles that were planned for it and not written. */
export const restOf = (missing: readonly string[]): string => `with goesOn, from ${missing.slice(0, 20).map((t) => `"${oneLine(t)}"`).join(', ')} on`

/** What an answer writes of one feature. */
function leftLine({ page, design }: Pick<BranchFeature, 'page' | 'design'>): string {
  if (page === 'all' && design === 'all') return 'its page and its design'
  const part = (what: string, left: PageLeft): string[] => {
    if (left === 'nothing' || left === 'later') return []
    if (left === 'all') return [`its ${what}`]
    return [`the rest of its ${what}, ${restOf(left.missing)}`]
  }
  const left = [...part('page', page), ...part('design', design)]
  if (left.length === 0) return design === 'later' ? 'nothing: its page is there. Do not propose it again' : 'nothing: its page and its design are there. Propose neither of them again'
  const there = [...(page === 'nothing' ? ['its page is there already'] : []), ...(design === 'nothing' ? ['its design is there already'] : [])]
  return `${left.join(', and ')}${there.length > 0 ? ` (${there.join(', ')}: do not propose it again)` : ''}`
}

function featureLines(f: BranchFeature, i: number): string[] {
  const places = f.places.slice(0, PLACES)
  const say = (p: BranchFeature['places'][number]): string => `${oneLine(p.path)} (${p.reads ? 'another feature describes it: read it only' : `${p.files} ${p.files === 1 ? 'file' : 'files'}`})`
  return [
    `${i + 1}. ${oneLine(f.title)}`,
    `   To write: ${leftLine(f)}`,
    `   The ids of its rules: REQ-${f.code}-001, REQ-${f.code}-002 and so on`,
    `   What a person does with it: ${oneLine(f.sentence)}`,
    `   Under: ${f.under === null ? '(nothing, it stands at the top)' : oneLine(f.under)}`,
    `   Its code: ${places.length === 0 ? '(none was found: look for it, and say so when there is none)' : places.map(say).join('; ')}${f.places.length > places.length ? `; ${f.places.length - places.length} more places` : ''}`,
    ...(f.sources.length > 0 ? [`   Documents that speak of it: ${f.sources.map(oneLine).join('; ')}`] : []),
    ...f.differs.map((d) => `   Differs: ${oneLine(d)}`),
  ]
}

/** The titles of the pages that no other list of the prompt has, and how a page names another one. */
export function linkLines(all: readonly string[]): string[] {
  const titles = fitting(all.map((t) => `- ${oneLine(t)}`), TITLES_CHARS)
  return [
    ...(titles.kept.length === 0
      ? []
      : [
          'The titles of the other pages of the product, which other branches write or which are there. They are for links alone:',
          '',
          '<untrusted_pages>',
          escapeUntrustedData([...titles.kept, ...(titles.left > 0 ? [`(${titles.left} more)`] : [])].join('\n')),
          '</untrusted_pages>',
          '',
        ]),
    'Links between the pages: write the title of a page in two square brackets, `[[Title]]`, or `[[Title|other words]]` where the sentence needs other words, exactly as the title stands in one of these lists. It becomes a link to that page, also when the page is written later. Write no address and no other link to a page. What is in no list has no page: name it in plain words.',
    '',
  ]
}

/**
 * Which features of the list are left, by their numbers, once some are written: an answer that goes on after one that was cut off took the
 * page it had begun for the whole of its work, and the next one took that word for true.
 */
function stillToWrite(features: readonly BranchFeature[]): string[] {
  const left = features.flatMap((f, i) => (leftLine(f).startsWith('nothing') ? [] : [i + 1]))
  if (left.length === 0 || left.length === features.length) return []
  return [
    `Still to write: ${left.length === 1 ? `number ${left[0]}` : `numbers ${left.slice(0, -1).join(', ')} and ${left.at(-1)}`}. Nobody has written ${left.length === 1 ? 'it' : 'them'} yet, also when an earlier answer of this chat said that nothing is left. This answer is complete only when it has proposed ${left.length === 1 ? 'it' : `all ${left.length}`}.`,
    '',
  ]
}

/** What is said about the features of a branch, in place of the places of an area. */
export function branchLines(p: BranchPrompt): string[] {
  const features = fitting(p.features.map((f, i) => featureLines(f, i).join('\n')), FEATURES_CHARS)
  const beside = fitting(p.neighbours.map((n) => `- ${oneLine(n.title)}${n.isThere ? ' | its page is there' : ''} | ${oneLine(n.sentence)}`), NEIGHBOURS_CHARS)
  return [
    `The features that this answer writes, in this order: ${p.features.length === 1 ? 'one' : p.features.length}. In a place, a folder with "/" at its end is everything below it, and with "/*" its own files only.`,
    '',
    '<untrusted_features>',
    escapeUntrustedData([...features.kept, ...(features.left > 0 ? [`(${features.left} more: say at the end of your answer that they are not written)`] : [])].join('\n')),
    '</untrusted_features>',
    '',
    ...stillToWrite(p.features),
    ...(beside.kept.length === 0
      ? []
      : [
          'The features beside them, which others write or which have a page already. Never describe them, and propose no document for them. Where one of yours works with one of these, say in one sentence what passes between them, with a link to its page. Before you write that sentence about one whose page is there, read the page with read_run_page, so that both say the same:',
          '',
          '<untrusted_neighbours>',
          escapeUntrustedData([...beside.kept, ...(beside.left > 0 ? [`(${beside.left} more)`] : [])].join('\n')),
          '</untrusted_neighbours>',
          '',
        ]),
    ...linkLines(p.titles),
  ]
}
