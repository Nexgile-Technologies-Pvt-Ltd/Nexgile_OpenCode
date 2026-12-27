/**
 * DOC-7: the starting structures of **Set up folders** (docs/specs/spec-folders.md, "Set up folders"). For a product that begins: by part of
 * the product, as a requirements document (ISO/IEC/IEEE 29148), by release. For one that exists: along its features, by repository, or step by
 * step when a system is replaced. Pure: the dialog shows what `planStructure` answers and sends what `arrangeBodies` makes of it.
 *
 * - The names and the lines that say what belongs in a folder are in the language of the person who sets them up; the team changes them.
 * - Only what is in no folder yet is put into one, unless the person asks to put everything in the new order.
 * - What a structure has no folder for stays where it is, and the dialog says how much that is.
 */
import { SPEC_CONTENTS_LIMITS, type ArrangeContentsBody, type FeatureTreeNode, type SpecFolder } from '@nexgile/platform-client'
import { sameFolderName, SPEC_FOLDER_MAX_DEPTH } from '@nexgile/spec-model/spec-contents'
import type { PartItem } from './model'

type T = (key: string, values?: Record<string, unknown>) => string

export const STRUCTURES = ['parts', 'requirements', 'releases', 'features', 'repositories', 'replacement'] as const
export type StructureId = (typeof STRUCTURES)[number]
/** Which of them ask for names, one on each line. */
export const NAMED_STRUCTURES: ReadonlySet<StructureId> = new Set(['parts', 'requirements', 'releases', 'replacement'])

export interface PlannedFolder {
  /** The index of the folder above it, which stands before it. */
  parent: number | null
  name: string
  description: string | null
  /** What goes into it. */
  items: PartItem[]
}

export interface StructureInput {
  structure: StructureId
  /** What the person typed: parts, releases or steps, one on each line. */
  names: string
  /** What may go into the folders, in the order it has. */
  items: readonly PartItem[]
  features: readonly Pick<FeatureTreeNode, 'id' | 'parentId' | 'title' | 'specs'>[]
  repositories: readonly { id: string; fullName: string }[]
}

/** The lines as names: trimmed, without list marks, each once in any case, cut to what a folder's name may be. */
export function linesOf(text: string): string[] {
  const out: string[] = []
  for (const line of text.split('\n')) {
    const name = line.replace(/\p{Cc}/gu, ' ').replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim().slice(0, SPEC_CONTENTS_LIMITS.nameChars).trim()
    if (name && !out.some((n) => sameFolderName(n, name))) out.push(name)
  }
  return out
}

/** The typed lines that no folder of the plan was made for, because one request makes `arrangeFolders` at most. */
export const linesLeftOut = (text: string, plan: readonly Pick<PlannedFolder, 'name'>[]): string[] => linesOf(text).filter((line) => !plan.some((f) => sameFolderName(f.name, line)))

interface Node {
  name: string
  description?: string | null
  items?: PartItem[]
  inside?: Node[]
}

export function planStructure(input: StructureInput, t: T): PlannedFolder[] {
  return flatten(NODES[input.structure](input, t))
}

const names = (input: StructureInput): Node[] => linesOf(input.names).map((name) => ({ name }))
const documents = (input: StructureInput, ...kinds: Array<'product' | 'steering' | 'system_design'>): PartItem[] => input.items.filter((i) => i.document && kinds.includes(i.document.kind))
/** What holds for the whole product: the first folder of most structures, with the project's own documents. */
const foundations = (input: StructureInput, t: T, inside: Node[] = []): Node => ({
  name: t('specs.contents.setUp.foundations'),
  description: t('specs.contents.setUp.foundationsFor'),
  items: documents(input, 'product', 'steering', 'system_design'),
  inside,
})

const NODES: Record<StructureId, (input: StructureInput, t: T) => Node[]> = {
  parts: (input, t) => [
    foundations(input, t, [
      { name: t('specs.contents.setUp.roles'), description: t('specs.contents.setUp.rolesFor') },
      { name: t('specs.contents.setUp.data'), description: t('specs.contents.setUp.dataFor') },
      { name: t('specs.contents.setUp.quality'), description: t('specs.contents.setUp.qualityFor') },
    ]),
    ...names(input),
    { name: t('specs.contents.setUp.interfaces'), description: t('specs.contents.setUp.interfacesFor') },
    { name: t('specs.contents.setUp.operation'), description: t('specs.contents.setUp.operationFor') },
  ],
  requirements: (input, t) => [
    { name: t('specs.contents.setUp.introduction'), description: t('specs.contents.setUp.introductionFor'), items: documents(input, 'product') },
    { name: t('specs.contents.setUp.constraints'), description: t('specs.contents.setUp.constraintsFor'), items: documents(input, 'steering') },
    { name: t('specs.contents.setUp.functions'), description: t('specs.contents.setUp.functionsFor'), inside: names(input) },
    { name: t('specs.contents.setUp.interfaces'), description: t('specs.contents.setUp.interfacesFor') },
    { name: t('specs.contents.setUp.data'), description: t('specs.contents.setUp.dataFor') },
    {
      name: t('specs.contents.setUp.quality'),
      description: t('specs.contents.setUp.qualityFor'),
      inside: [
        { name: t('specs.contents.setUp.security'), description: t('specs.contents.setUp.securityFor') },
        { name: t('specs.contents.setUp.speed'), description: t('specs.contents.setUp.speedFor') },
        { name: t('specs.contents.setUp.usability'), description: t('specs.contents.setUp.usabilityFor') },
      ],
    },
    { name: t('specs.contents.setUp.architecture'), description: t('specs.contents.setUp.architectureFor'), items: documents(input, 'system_design') },
    { name: t('specs.contents.setUp.verification'), description: t('specs.contents.setUp.verificationFor') },
  ],
  releases: (input, t) => [foundations(input, t), ...names(input)],
  replacement: (input, t) => [
    foundations(input, t),
    { name: t('specs.contents.setUp.today'), description: t('specs.contents.setUp.todayFor') },
    { name: t('specs.contents.setUp.target'), description: t('specs.contents.setUp.targetFor') },
    { name: t('specs.contents.setUp.steps'), description: t('specs.contents.setUp.stepsFor'), inside: names(input) },
    { name: t('specs.contents.setUp.switch'), description: t('specs.contents.setUp.switchFor') },
  ],
  features: (input, t) => {
    const specs = new Map(input.items.filter((i) => i.spec).map((i) => [i.id, i]))
    const at = new Set(input.features.map((f) => f.id))
    // a spec that changes several features goes to the first of them, as the tree reads
    const branch = (parentId: string | null, depth: number): Node[] =>
      depth > 20 ? [] : input.features.filter((f) => (f.parentId !== null && at.has(f.parentId) ? f.parentId : null) === parentId).flatMap((f) => {
        const items = f.specs.flatMap((s) => {
          const item = specs.get(s.id)
          specs.delete(s.id)
          return item ? [item] : []
        })
        const inside = branch(f.id, depth + 1)
        return items.length > 0 || inside.length > 0 ? [{ name: cut(f.title), items, inside }] : []
      })
    const tree = branch(null, 1)
    return tree.length > 0 ? [foundations(input, t), ...tree] : []
  },
  repositories: (input, t) => {
    const short = (fullName: string) => fullName.split('/').at(-1)!
    const twice = (name: string) => input.repositories.filter((r) => sameFolderName(short(r.fullName), name)).length > 1
    const folders = input.repositories.flatMap((r) => {
      const items = input.items.filter((i) => i.spec?.repositoryId === r.id)
      return items.length > 0 ? [{ name: cut(twice(short(r.fullName)) ? r.fullName : short(r.fullName)), description: t('specs.contents.setUp.repositoryFor', { name: r.fullName }), items }] : []
    })
    return folders.length > 0 ? [foundations(input, t), ...folders] : []
  },
}

const cut = (name: string): string => name.replace(/\s+/g, ' ').trim().slice(0, SPEC_CONTENTS_LIMITS.nameChars).trim()

/**
 * The nodes as a list, parents first, within what one request may hold. A folder deeper than the fifth level, or past the hundredth, is left
 * out, and what it would hold goes into the folder above it. Two beside each other with the same name are one.
 */
function flatten(nodes: readonly Node[]): PlannedFolder[] {
  const out: PlannedFolder[] = []
  // level by level, so that a large tree loses its deepest folders and not its last ones
  let level: Array<{ node: Node; parent: number | null }> = nodes.map((node) => ({ node, parent: null }))
  const add = ({ node, parent }: (typeof level)[number], depth: number): typeof level => {
    const same = out.findIndex((f) => f.parent === parent && sameFolderName(f.name, node.name))
    const fits = node.name !== '' && depth <= SPEC_FOLDER_MAX_DEPTH && (same >= 0 || out.length < SPEC_CONTENTS_LIMITS.arrangeFolders)
    const at = same >= 0 ? same : fits ? out.push({ parent, name: node.name, description: node.description ?? null, items: [] }) - 1 : parent
    if (at !== null) out[at]!.items.push(...(node.items ?? []))
    return (node.inside ?? []).map((inside) => ({ node: inside, parent: at }))
  }
  for (let depth = 1; level.length > 0; depth++) level = level.flatMap((entry) => add(entry, depth))
  return inTreeOrder(out)
}

function inTreeOrder(folders: readonly PlannedFolder[]): PlannedFolder[] {
  const out: PlannedFolder[] = []
  const walk = (parent: number | null, to: number | null) =>
    folders.forEach((f, i) => {
      if (f.parent === parent) walk(i, out.push({ ...f, parent: to }) - 1)
    })
  walk(null, null)
  return out
}

/** The plan without the folders that were taken out: what is in one goes with it, and stays where it is. */
export function withoutFolders(plan: readonly PlannedFolder[], left: ReadonlySet<number>): PlannedFolder[] {
  const to = new Map<number, number>()
  const out: PlannedFolder[] = []
  plan.forEach((f, i) => {
    if (left.has(i) || (f.parent !== null && !to.has(f.parent))) return
    to.set(i, out.push({ ...f, parent: f.parent === null ? null : to.get(f.parent)! }) - 1)
  })
  return out
}

/** Which folders of the plan are there already, under their names. */
export function thereAlready(plan: readonly PlannedFolder[], folders: readonly SpecFolder[]): Array<string | null> {
  const ids: Array<string | null> = []
  for (const f of plan) {
    const parentId = f.parent === null ? null : ids[f.parent]
    ids.push(f.parent !== null && parentId === null ? null : (folders.find((there) => there.parentId === (parentId ?? null) && sameFolderName(there.name, f.name))?.id ?? null))
  }
  return ids
}

/**
 * What is sent: one request, and another for each further 500 specs and documents. A folder that holds only what is in it already changes
 * nothing. `start`: a spec is started in each new folder that would be empty, under its name; it holds the titles there are, so that no
 * spec is made a second time. Null: none is started.
 */
export function arrangeBodies(plan: readonly PlannedFolder[], folders: readonly SpecFolder[], start: readonly string[] | null): ArrangeContentsBody[] {
  if (plan.length === 0) return []
  const there = thereAlready(plan, folders)
  const isParent = new Set(plan.map((f) => f.parent))
  const titles = [...(start ?? [])]
  let started = 0
  const bodies: ArrangeContentsBody[] = []
  let room = 0
  plan.forEach((f, i) => {
    const waiting = f.items.filter((item) => there[i] === null || item.folderId !== there[i]).map((item) => ({ kind: item.kind, id: item.id }))
    const starts = start !== null && there[i] === null && f.items.length === 0 && !isParent.has(i) && started < SPEC_CONTENTS_LIMITS.arrangeSpecs && !titles.some((title) => sameFolderName(title, f.name))
    if (starts) {
      started++
      titles.push(f.name)
    }
    do {
      if (bodies.length === 0 || (room === 0 && waiting.length > 0)) {
        bodies.push({ to: null, folders: plan.map(({ parent, name, description }) => ({ parent, name, ...(description ? { description } : {}), entries: [], specs: [] })) })
        room = SPEC_CONTENTS_LIMITS.entries
      }
      const now = waiting.splice(0, room)
      room -= now.length
      bodies.at(-1)!.folders[i]!.entries.push(...now)
    } while (waiting.length > 0)
    if (starts) bodies[0]!.folders[i]!.specs.push({ name: f.name, type: 'feature', ...(f.description ? { description: f.description } : {}) })
  })
  return bodies
}
