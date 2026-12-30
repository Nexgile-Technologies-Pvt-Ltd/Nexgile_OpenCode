/**
 * WHL-1: what the agent is told that writes one branch of the tree of a run (docs/specs/recovery-runs.md, "Branches"). The
 * features are settled: a person approved the tree, so an answer neither looks for features nor gives them other names. It
 * gets the ones beside its own as well, so that a page links to another one in place of describing it again.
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
/** Places of one feature that its lines name, the largest first. */
const PLACES = 40

export interface BranchFeature {
  name: string
  /** What a person does with it. */
  sentence: string
  /** The one it stands under, by its title; null: it is a large feature of the product. */
  under: string | null
  /** Its places in the repository of the area, and in others (`<repository>//<path>`). `reads`: written down by another feature. */
  places: Array<{ path: string; files: number; reads: boolean }>
  sources: string[]
  differs: string[]
}
export interface BranchNeighbour {
  name: string
  sentence: string
  /** The name of its page when the project has it already. */
  page: string | null
}
export interface BranchPrompt {
  features: BranchFeature[]
  neighbours: BranchNeighbour[]
}

const DIFFERS: Record<ProductDifference['kind'], string> = { differs: 'the code does something else than a document says', contradicts: 'two sources say the opposite', missing: 'nothing says what should be', unclear: 'it can be read in two ways', written_twice: 'it is written in two places' }

/** The branch with the words of its features. `rows`: the tree; `own`: the repository of the branch; `pageOf`: the names of the project's pages by their ids. */
export function branchPrompt(branch: Pick<AreaBranch, 'features' | 'neighbours'>, rows: readonly ProductFeature[], own: string | null, pageOf: ReadonlyMap<string, string>): BranchPrompt {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const here = (ids: readonly string[]): ProductFeature[] => ids.flatMap((id) => byId.get(id) ?? [])
  const named = (p: ProductPlace): string => (p.repositoryId === own ? p.path : `${p.repository}//${p.path}`)
  return {
    features: here(branch.features).map((r) => ({
      name: r.name,
      sentence: r.sentence,
      under: r.parentId === null ? null : (byId.get(r.parentId)?.name ?? null),
      places: r.places.toSorted((a, b) => Number(a.alsoRead ?? false) - Number(b.alsoRead ?? false) || b.files - a.files).map((p) => ({ path: named(p), files: p.files, reads: p.alsoRead === true })),
      sources: r.sources.map((s) => s.title),
      differs: r.differences.map((d) => `${DIFFERS[d.kind]}: ${d.text}`),
    })),
    neighbours: here(branch.neighbours).map((r) => ({ name: r.name, sentence: r.sentence, page: r.documentId === null ? null : (pageOf.get(r.documentId) ?? null) })),
  }
}

function featureLines(f: BranchFeature, i: number): string[] {
  const places = f.places.slice(0, PLACES)
  const say = (p: BranchFeature['places'][number]): string => `${oneLine(p.path)} (${p.reads ? 'another feature describes it: read it only' : `${p.files} ${p.files === 1 ? 'file' : 'files'}`})`
  return [
    `${i + 1}. ${oneLine(f.name)}`,
    `   What a person does with it: ${oneLine(f.sentence)}`,
    `   Under: ${f.under === null ? '(nothing, it stands at the top)' : oneLine(f.under)}`,
    `   Its code: ${places.length === 0 ? '(none was found: look for it, and say so when there is none)' : places.map(say).join('; ')}${f.places.length > places.length ? `; ${f.places.length - places.length} more places` : ''}`,
    ...(f.sources.length > 0 ? [`   Documents that speak of it: ${f.sources.map(oneLine).join('; ')}`] : []),
    ...f.differs.map((d) => `   Differs: ${oneLine(d)}`),
  ]
}

/** What is said about the features of a branch, in place of the places of an area. */
export function branchLines(p: BranchPrompt): string[] {
  const features = fitting(p.features.map((f, i) => featureLines(f, i).join('\n')), FEATURES_CHARS)
  const beside = fitting(p.neighbours.map((n) => `- ${oneLine(n.name)}${n.page === null ? '' : ` | its page is there: ${n.page}`} | ${oneLine(n.sentence)}`), NEIGHBOURS_CHARS)
  return [
    `The features that this answer writes, in this order: ${p.features.length === 1 ? 'one' : p.features.length}. In a place, a folder with "/" at its end is everything below it, and with "/*" its own files only.`,
    '',
    '<untrusted_features>',
    escapeUntrustedData([...features.kept, ...(features.left > 0 ? [`(${features.left} more: say at the end of your answer that they are not written)`] : [])].join('\n')),
    '</untrusted_features>',
    '',
    ...(beside.kept.length === 0
      ? []
      : [
          'The features beside them, which others write or which have a page already. Never describe them, and propose no document for them. Where one of yours works with one of these, say in one sentence what passes between them and name it by its title, exactly as it stands here:',
          '',
          '<untrusted_neighbours>',
          escapeUntrustedData([...beside.kept, ...(beside.left > 0 ? [`(${beside.left} more)`] : [])].join('\n')),
          '</untrusted_neighbours>',
          '',
        ]),
  ]
}
