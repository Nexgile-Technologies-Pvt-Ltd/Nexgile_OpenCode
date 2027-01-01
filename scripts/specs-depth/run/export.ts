/**
 * Everything that a project holds after a part of a run, as the counter reads it (MSR-2, shape.ts): the pages with their
 * sources and comments, the open questions, the map of the system, and what the agent was given to read. It reads what the
 * pages of the web app read, as the same person.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import type { OpenPoint } from '@nexgile/platform-client'
import { hasCases } from '../../../packages/spec-model/src/cased-requirements.ts'
import { hasOwnText } from '../../../packages/spec-model/src/starter-text.ts'
import { all } from '../all-pages.ts'
import { SHOP_CODE_DIR, type ProductId } from '../material/places.ts'
import { shopHistory } from '../material/shop-repository.ts'
import { parseExport, type RunExport, type RunPage, type RunPart } from '../shape.ts'
import { CannotRun, PRODUCT_OF, type RunState } from './state.ts'
import type { World } from './world.ts'

const AT_ONCE = 6
/** The platform writes the text of a page down two to ten seconds after its last change. */
export const SETTLED_MS = 12_000
const PAGE = 100
/** The pages of guidance come with the project, in the same moment. The first page of a person or an agent takes longer. */
const WITH_PROJECT_MS = 5_000

async function each<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += AT_ONCE) out.push(...(await Promise.all(items.slice(i, i + AT_ONCE).map(work))))
  return out
}

/** The names above something, from the top. */
function pathIn(parents: ReadonlyMap<string, { name: string; parentId: string | null }>, id: string | null | undefined): string[] {
  const names: string[] = []
  for (let at = id ? parents.get(id) : undefined; at && names.length < 20; at = at.parentId ? parents.get(at.parentId) : undefined) names.unshift(at.name)
  return names
}

type Listed = Pick<RunPage, 'id' | 'name' | 'kind' | 'path'> & { of: string | null }

/** Every page that the tree of the project shows. */
async function pagesOf(w: World, projectId: string): Promise<Listed[]> {
  const params = { orgId: w.orgId, projectId }
  const [contents, features] = await Promise.all([w.api.call('specs.contents.get', { params }), w.api.call('specs.features.tree', { params })])
  const folders = new Map(contents.tree.folders.map((f) => [f.id, f]))
  const placed = new Map(contents.tree.places.map((p) => [p.id, pathIn(folders, p.folderId)]))
  const above = new Map(features.items.map((f) => [f.id, { name: f.title, parentId: f.parentId }]))
  return [
    ...contents.documents.map((d) => ({ id: d.id, name: d.title, kind: d.kind, of: null, path: placed.get(d.id) ?? [] })),
    ...features.items.map((f) => ({ id: f.id, name: f.title, kind: 'feature', of: null, path: pathIn(above, f.parentId) })),
    ...contents.specs.flatMap((s) => s.documents.map((d) => ({ id: d.id, name: s.title, kind: d.kind, of: s.id, path: placed.get(s.id) ?? [] }))),
  ]
}

type Comment = RunExport['comments'][number]
type Source = RunPage['sources'][number]

type Question = RunExport['questions'][number]
type LeftOut = RunPage['leftOut'][number]
type Thread = Awaited<ReturnType<typeof threadsOf>>[number]

const threadsOf = (w: World, documentId: string) =>
  all((cursor) => w.api.call('specs.comments.listThreads', { params: { orgId: w.orgId, documentId }, query: { status: 'all', ...(cursor ? { cursor } : {}) } }))

const saidIn = (t: Thread): string => t.comments.filter((c) => c.deletedAt === null).map((c) => c.body).join('\n\n')

/** DPH-5: what an agent asks at a requirement because nothing it read says it. A place where two sources differ asks something too, and stays a comment. */
const isQuestion = (t: Thread): boolean => t.byAgent && t.kind === 'missing' && t.flag !== undefined && (t.flag.question !== null || /[?？؟]\s*$/u.test(saidIn(t)))

/** The cases that somebody said are not needed for a requirement, with the reason. Without `specs.full_depth` nobody looks. */
async function leftOutOf(w: World, page: Listed): Promise<LeftOut[]> {
  if (!hasCases(page.kind)) return []
  const { requirements } = await w.api.call('specs.caseStates.get', { params: { orgId: w.orgId, documentId: page.id } })
  return requirements.flatMap((r) => r.cases.flatMap((c): LeftOut[] => (c.state === 'not_needed' && c.reason && !c.isOutdated ? [{ requirement: r.title, case: c.caseId, why: c.reason }] : [])))
}

async function readPage(w: World, page: Listed, projectAt: string): Promise<{ page: RunPage; comments: Comment[]; questions: Question[] }> {
  const params = { orgId: w.orgId, documentId: page.id }
  const [document, sources, threads, leftOut] = await Promise.all([
    w.api.call('specs.document.get', { params }),
    all((cursor) => w.api.call('specs.sources.list', { params, query: cursor ? { cursor } : {} })),
    threadsOf(w, page.id),
    leftOutOf(w, page),
  ])
  const code = (c: { path: string; lineFrom?: number | null } | null) => (c ? `${c.path}${c.lineFrom ? `:${c.lineFrom}` : ''}` : '')
  return {
    page: {
      ...page,
      // a page that an agent proposed with its text is at its first revision too, and so are the empty design and tasks of a new spec
      starter: document.revision === 1 && (Date.parse(document.createdAt) - Date.parse(projectAt) < WITH_PROJECT_MS || !hasOwnText(document.markdown)),
      markdown: document.markdown,
      sources: sources.filter((s) => !s.anchorGone).map((s): Source => ({ place: s.anchor, kind: s.kind, name: s.name ?? code(s.code), words: s.quote ?? '' })),
      leftOut,
    },
    questions: threads.filter(isQuestion).map((t): Question => ({ id: t.id, page: page.id, text: [saidIn(t), t.flag!.says, ...(t.flag!.question?.answers ?? []).map((a) => a.title)].filter(Boolean).join('\n') })),
    comments: threads.filter((t) => !isQuestion(t)).map((t): Comment => ({
      id: t.id,
      page: page.id,
      kind: t.kind ?? (t.difference ? 'differs' : null),
      text: saidIn(t),
      words: t.anchor.type === 'range' ? t.anchor.quote.exact : null,
      by: t.byAgent ? 'agent' : 'person',
    })),
  }
}

const textOf = (p: OpenPoint): string =>
  [p.title, p.note, p.assumed && `Assumed: ${p.assumed}`, p.howToCheck, p.ifWrong && `If that is wrong: ${p.ifWrong}`, ...p.sides.flatMap((s) => (s.says ? `${s.name ?? s.kind}: ${s.says}` : []))].filter(Boolean).join('\n')

async function openPoints(w: World, projectId: string): Promise<RunExport['questions']> {
  const points = await all((cursor) => w.api.call('specs.openPoints.list', { params: { orgId: w.orgId, projectId }, query: { state: 'all', ...(cursor ? { cursor } : {}) } }))
  return points.map((p) => ({ id: p.id, page: p.links.find((l) => l.document)?.document?.id ?? p.rule?.document?.id ?? null, text: textOf(p) }))
}

/** What the run looked for in the code and did not find: it stands on no page, and people read it beside them. */
async function onlyOnPaper(w: World, projectId: string): Promise<Comment[]> {
  if (!w.part.recoveryId) return []
  const params = { orgId: w.orgId, projectId, runId: w.part.recoveryId }
  if (!(await w.api.call('specs.recovery.get', { params })).withSources) return []
  const { onPaper } = await w.api.call('specs.recovery.sources', { params })
  return onPaper.map((p) => ({ id: p.id, page: null, kind: 'missing', text: `No code does what ${p.file?.name ?? p.ticket?.key ?? 'a source'} promises: ${p.says}`, words: p.quote, by: 'agent' }))
}

type Material = RunExport['material'][number]

async function knowledge(w: World, projectId: string): Promise<Material[]> {
  const params = { orgId: w.orgId, projectId }
  const [files, { folders }] = await Promise.all([
    all((cursor) => w.api.call('specs.knowledge.project.list', { params, query: { limit: PAGE, ...(cursor ? { cursor } : {}) } })),
    w.api.call('specs.knowledge.project.folders.list', { params }),
  ])
  const names = new Map(folders.map((f) => [f.id, f.name.toLowerCase()]))
  return each(files, async (f) => {
    const parts: string[] = []
    for (let from = 0; ; ) {
      const text = await w.api.call('specs.knowledge.text', { params: { orgId: w.orgId, fileId: f.id }, query: { from } })
      parts.push(...text.parts.map((p) => p.text))
      from = (text.parts.at(-1)?.part ?? text.total) + 1
      if (from >= text.total) break
    }
    const folder = f.folderId ? names.get(f.folderId) : undefined
    return { name: folder ? `${folder}/${f.name}` : f.name, text: parts.join('\n') }
  })
}

function filesBelow(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).toSorted()
}

/** The shop's code as it was put into the made-up Git host, and its history: a page about the code says when and why something came. */
const code = (): Material[] => [...filesBelow(SHOP_CODE_DIR).map((file) => ({ name: relative(SHOP_CODE_DIR, file), text: readFileSync(file, 'utf8') })), { name: 'history of the repository', text: shopHistory() }]

async function tickets(): Promise<Material[]> {
  // it brings Playwright along
  const { shopTickets } = await import('../material/load.ts')
  return shopTickets().tickets.map((t) => ({ name: t.key, text: [`${t.type}, ${t.status}: ${t.title}`, ...t.text, ...(t.comments ?? []).map((c) => `${c.by}, ${c.at}: ${c.text}`)].join('\n') }))
}

async function materialOf(w: World, projectId: string, product: ProductId, asked: RunExport['questions']): Promise<Material[]> {
  const said = asked.map((q) => q.text)
  return [
    ...(await knowledge(w, projectId)),
    ...(product === 'shop' ? [...code(), ...(await tickets())] : []),
    ...(said.length > 0 ? [{ name: 'what the person answered', text: said.join('\n') }] : []),
  ]
}

async function mapOf(w: World, projectId: string): Promise<RunExport['map']> {
  const { boxes, arrows } = await w.api.call('specs.designMap.get', { params: { orgId: w.orgId, projectId }, query: { level: 'system' } })
  return { boxes: boxes.map(({ id, name, kind, parent, line, state }) => ({ id, name, kind, parent, line, state })), arrows }
}

export async function collect(w: World, run: Pick<RunState, 'commit' | 'model' | 'switches' | 'parts'>, part: RunPart): Promise<RunExport> {
  const projectId = w.part.project!.id
  const { requests, errors, seconds, usd } = w.part
  // the meeting goes on in the product of `new`: what was asked and answered there holds on its pages
  const asked = [...(part === 'change' ? (run.parts.new?.questions ?? []) : []), ...w.part.questions]
  const [listed, { createdAt }] = await Promise.all([pagesOf(w, projectId), w.api.call('specs.projects.get', { params: { orgId: w.orgId, projectId } })])
  const read = await each(listed, (page) => readPage(w, page, createdAt))
  const [points, paper, map, material] = await Promise.all([openPoints(w, projectId), onlyOnPaper(w, projectId), mapOf(w, projectId), materialOf(w, projectId, PRODUCT_OF[part], asked)])
  return parseExport({
    format: 1,
    commit: run.commit,
    at: new Date(w.now()).toISOString(),
    product: PRODUCT_OF[part],
    part,
    model: run.model,
    switches: run.switches,
    pages: read.map((r) => r.page),
    questions: [...asked, ...points, ...read.flatMap((r) => r.questions)],
    comments: [...read.flatMap((r) => r.comments), ...paper],
    requests,
    errors,
    map,
    material,
    seconds: Math.round(seconds),
    usd,
  } satisfies RunExport)
}

const plainName = (name: string): string => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'page'

/**
 * Writes an export as a folder: `export.json`, and beside it a file for each page and each piece of the material. The
 * folder is there as a whole or not at all, and an export of before stays until the new one is complete.
 */
export function writeExport(dir: string, value: RunExport, write: (file: string, text: string) => void = writeFileSync): void {
  const made = `${dir}.new`
  const taken = new Set<string>()
  const put = (file: string, text: string): string => {
    mkdirSync(dirname(join(made, file)), { recursive: true })
    write(join(made, file), text)
    return file
  }
  const nameFor = (folder: string, name: string, end: string): string => {
    for (let n = 1; ; n++) {
      const file = `${folder}/${name}${n === 1 ? '' : `-${n}`}${end}`
      if (taken.has(file)) continue
      taken.add(file)
      return file
    }
  }
  try {
    rmSync(made, { recursive: true, force: true })
    const pages = value.pages.map(({ markdown, ...p }) => ({ ...p, file: put(nameFor('pages', plainName(p.of ? `${p.name} ${p.kind}` : p.name), '.md'), markdown) }))
    const material = value.material.map(({ text, ...m }) => ({ ...m, file: put(nameFor('material', plainName(m.name), '.txt'), text) }))
    put('export.json', `${JSON.stringify({ ...value, pages, material }, null, 2)}\n`)
    rmSync(dir, { recursive: true, force: true })
    renameSync(made, dir)
  } catch (error) {
    rmSync(made, { recursive: true, force: true })
    if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw new CannotRun(`The disk is full, so nothing was exported into ${dir}. Make room, and go on with the step "export"`)
    throw error
  }
}
