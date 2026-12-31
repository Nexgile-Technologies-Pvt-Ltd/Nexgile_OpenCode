/**
 * How well the history of the made-up shop was read into finished items and phases (PAS-1): the result of a project beside
 * docs/test-scenarios/depth/shop-history.json, which says what a reader of the 60 commits should find.
 *
 * Each commit of the sheet that somebody outside of the team would notice has to be in an item under the right feature. A
 * phase of the sheet is found when more than half of its commits are in one phase of the result that no other one has.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PastWork, PastWorkItem, PastWorkLeftOutPage } from '@nexgile/platform-client'
import { answersOf } from './answers.ts'
import { MATERIAL_DIR } from './material/places.ts'

export const SHOP_HISTORY_FILE = join(MATERIAL_DIR, 'shop-history.json')

export interface HistorySheet {
  works: Array<{ commit: string; told?: false; features?: Array<string | null> }>
  phases: Array<{ about: string; from: string; to: string }>
}
export const readHistorySheet = (): HistorySheet => JSON.parse(readFileSync(SHOP_HISTORY_FILE, 'utf8')) as HistorySheet

export interface PastWorkResult {
  phases: PastWork['phases']
  items: readonly PastWorkItem[]
  leftOut: PastWorkLeftOutPage['works']
}
export interface Compared {
  works: { all: number; right: number; missing: string[]; wrong: Array<{ commit: string; feature: string | null; expected: string[] }> }
  /** Told although nobody outside of the team notices it. */
  tooMuch: string[]
  /** Commits that are in no item and in no list of what is not told. */
  lost: string[]
  phases: Array<{ about: string; found: string | null }>
}

/** A title without its tickets, as the reading keeps it or not. */
const plain = (title: string): string => title.replace(/\s*\((?:[A-Z]+-\d+(?:, )?)+\)/g, '').trim().toLowerCase()

/** The ids of the sheet's features by all the names that they have. */
export function featureNames(): Map<string, string> {
  const features = answersOf('shop').features as Array<{ id: string; name: string; alsoCalled: string[] }>
  return new Map(features.flatMap((f) => [f.name, ...f.alsoCalled].map((name) => [name.toLowerCase(), f.id] as const)))
}

export function compareHistory(sheet: HistorySheet, result: PastWorkResult, ids: ReadonlyMap<string, string>): Compared {
  const itemOf = new Map(result.items.flatMap((i) => i.sources.filter((s) => s.kind !== 'ticket').map((s) => [plain(s.title), i] as const)))
  const left = new Set(result.leftOut.map((w) => plain(w.title)))
  const out: Compared = { works: { all: 0, right: 0, missing: [], wrong: [] }, tooMuch: [], lost: [], phases: [] }
  for (const { commit, features } of sheet.works) {
    const item = itemOf.get(plain(commit))
    if (!item && !left.has(plain(commit))) out.lost.push(commit)
    if (!features) {
      if (item) out.tooMuch.push(commit)
      continue
    }
    out.works.all++
    if (!item) {
      out.works.missing.push(commit)
      continue
    }
    const name = item.feature?.name ?? null
    // a name that is none of the sheet's features is work for none of them
    const id = name === null ? null : (ids.get(name.toLowerCase()) ?? null)
    if (features.includes(id)) out.works.right++
    else out.works.wrong.push({ commit, feature: name, expected: features.map((f) => f ?? 'none of them') })
  }
  const taken = new Set<string>()
  for (const { about, from, to } of sheet.phases) {
    const [first, last] = [from, to].map((c) => sheet.works.findIndex((w) => w.commit === c)) as [number, number]
    const own = sheet.works.slice(first, last + 1).flatMap((w) => (w.features ? [itemOf.get(plain(w.commit))?.phaseId ?? null] : []))
    const phase = result.phases.find((p) => !taken.has(p.id) && own.filter((id) => id === p.id).length > own.length / 2)
    if (phase) taken.add(phase.id)
    out.phases.push({ about, found: phase?.name ?? null })
  }
  return out
}

export function sayCompared({ works, tooMuch, lost, phases }: Compared): string {
  const list = (title: string, lines: readonly string[]) => (lines.length > 0 ? ['', `${title}:`, ...lines.map((l) => `- ${l}`)] : [])
  return [
    `Under the right feature: ${works.right} of ${works.all} (${((works.right / works.all) * 100).toFixed(0)} %, target 95 %)`,
    `Phases: ${phases.filter((p) => p.found !== null).length} of ${phases.length}`,
    `In no item and in no list of what is not told: ${lost.length} (target 0)`,
    ...list('Not told', works.missing),
    ...list('Under another feature', works.wrong.map((w) => `${w.commit}: ${w.feature ?? 'no feature'}, expected ${w.expected.join(' or ')}`)),
    ...list('Told, and nobody outside of the team notices it', tooMuch),
    ...list('Lost', lost),
    ...list('Phases', phases.map((p) => `${p.about}: ${p.found ?? 'NOT found'}`)),
  ].join('\n')
}

export interface PastWorkOptions {
  org?: string
  project?: string
  as?: string
  /** Has the history read, and waits for it. */
  start?: boolean
  /** Deletes what was read before, and has all of it read. */
  again?: boolean
}

/** Every page of a list. */
async function pages<T>(page: (cursor: string | undefined) => Promise<{ list: readonly T[]; next: string | null }>): Promise<T[]> {
  const out: T[] = []
  let cursor: string | undefined
  do {
    const { list, next } = await page(cursor)
    out.push(...list)
    cursor = next ?? undefined
  } while (cursor !== undefined)
  return out
}

/** What a project of the local stack has of the work that is already done, read as a person of it. */
export async function pastWorkOfProject({ org: slug = 'acme-dev', project: key = 'SHOP', as = slug === 'globex-dev' ? 'owner@globex.test' : 'owner@acme.test', start = false, again = false }: PastWorkOptions): Promise<PastWorkResult & { now: PastWork }> {
  // they bring Playwright along, which the comparison does not need
  const [{ signedInRequestContext }, { platformClient }] = await Promise.all([import('../../apps/web/e2e/support/fixtures.ts'), import('../../apps/web/e2e/support/platform.ts')])
  const { request } = await signedInRequestContext(as)
  try {
    const api = platformClient(request)
    const org = (await api.call('orgs.list', {})).items.find((o) => o.slug === slug)
    if (!org) throw new Error(`${as} is in no organisation "${slug}"`)
    const project = (
      await pages(async (cursor) => {
        const { items, nextCursor } = await api.call('specs.projects.list', { params: { orgId: org.id }, query: { limit: 100, cursor } })
        return { list: items, next: nextCursor }
      })
    ).find((p) => p.key === key)
    if (!project) throw new Error(`there is no project ${key} in ${slug}`)
    const params = { orgId: org.id, projectId: project.id }
    let now = await api.call('specs.pastWork.get', { params })
    if (again && now.reading) await api.call('specs.pastWork.delete', { params })
    if (start || again) {
      now = await api.call('specs.pastWork.start', { params, body: {} })
      while (now.reading && ['collecting', 'reading', 'phases'].includes(now.reading.state)) {
        await Bun.sleep(3_000)
        now = await api.call('specs.pastWork.get', { params })
      }
    }
    if (!now.reading) throw new Error('the history of this project was never read: --start')
    const { state, pause, error } = now.reading
    if (state !== 'done') throw new Error(`the reading is ${state}${pause ? ` (${[pause, error].filter(Boolean).join(': ')})` : ''}`)
    const itemsOf = (state?: 'taken_out') =>
      pages(async (cursor) => {
        const page = await api.call('specs.pastWork.items', { params, query: { state, cursor } })
        return { list: page.items, next: page.nextCursor }
      })
    // what somebody took out by hand was told by the agent all the same
    const items = [...(await itemsOf()), ...(await itemsOf('taken_out'))]
    const leftOut = await pages(async (cursor) => {
      const page = await api.call('specs.pastWork.leftOut', { params, query: { cursor } })
      return { list: page.works, next: page.nextCursor }
    })
    return { now, phases: now.phases, items, leftOut }
  } finally {
    await request.dispose()
  }
}

/** The finished items by their phases, as a person would read them. */
export const sayItems = ({ phases, items }: PastWorkResult): string =>
  phases
    .map((p) => {
      const own = items.filter((i) => i.phaseId === p.id)
      return [`${p.name}, ${p.from.slice(0, 10)} to ${p.to.slice(0, 10)}`, ...own.map((i) => `- ${i.title} [${i.feature?.name ?? 'no feature'}] (${i.sources.map((s) => s.name).join(' ')})${i.takenOut ? ', taken out by hand' : ''}`)].join('\n')
    })
    .join('\n\n')
