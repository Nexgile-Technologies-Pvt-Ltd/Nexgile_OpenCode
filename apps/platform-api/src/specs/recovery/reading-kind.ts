/**
 * WHL-1: the agent jobs of the reading of a run: `read_product` (some files of the code, or some documents, sorted by what
 * people do with them; and what the documents of a feature say, held against its code) and `product_tree` (one tree of what
 * all of them found, and once more what was wrong with it), with the prompts of `@nexgile/spec-model/product-reading`.
 *
 * - Only the work of a recovery run creates them (reading.ts); SAG-01's create route does not list the kinds.
 * - A reader gets the files and documents of its part and nothing else: no tool, no memory, no word of the other parts.
 * - The code is read from the Git host when the prompt is made, at the commit of the plan, with credentials masked, and is kept
 *   nowhere. What is kept of an answer are names, sentences, paths and titles.
 * - The model of a piece is the one that the work of the run gave it (TIM-3, step-models.ts). In a run without a word the code runs on
 *   the quick model of the project, since it is much and simple, and so does the comparison, which sees sentences and no document;
 *   documents and the tree run on the default one.
 * - No model thinks before it answers (`thinking`). Measured (bench/product-tree): with thinking a part of 54 files took
 *   two minutes and not ten seconds, and a tree of 100 findings did not end within ten minutes. The prompts have the answer
 *   itself hold what has to be weighed, and code checks it.
 */
import { throughOutage, type OrgTx } from '@nexgile/db'
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { buildComparePrompt, buildReadPartPrompt, buildTreePrompt, buildTreeRepairPrompt, parseCompareReply, parsePartReply, parseTreeReply, repairTree, type ComparedFeature, type PartItem } from '@nexgile/spec-model/product-reading'
import { linesToAgents } from '@nexgile/spec-model/product-odd'
import { buildNewTreePrompt, buildReadPlanPrompt, parseNewTreeReply } from '@nexgile/spec-model/product-reading-new'
import type { ToldSource } from '@nexgile/spec-model/source-trust'
import { fileOutline } from '@nexgile/shared/codebase-index/file-outline'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { RetryJobAt } from '../../jobs/registry.ts'
import { knowledgeFileText } from '../../knowledge/text.ts'
import { quickModelOf } from '../agent-chat/models.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import { atMost } from '../at-most.ts'
import { authorizeSpecs } from '../authz.ts'
import type { HiddenFromAgent } from '../design-docs/agent-ignore.ts'
import { failureOf } from '../design-docs/link-check.ts'
import { CODE_FILE_MAX_BYTES, codeRepositories, READS_AT_ONCE, type CodeRepository } from '../rule-evidence/check.ts'
import { codeFileText } from '../rule-evidence/file-text.ts'
import { projectWritingStandard } from '../templates.ts'
import type { ReadingEnv } from './reading.ts'
import { writtenForProduct } from './new-product.ts'
import { READ_LIMITS, type DocumentPiece } from './read-parts.ts'
import { requiredByPages } from './planned-pages.ts'
import { openSources } from './reading-documents.ts'
import { keptOrders } from './orders.ts'
import { readingOfJob, readReadings, writeReading, type ReadingAnswer, type ReadingRow } from './reading-store.ts'
import { countsAs } from './source-lines.ts'
import { writtenDay } from './source-words.ts'
import { toldOfFiles } from './sources.ts'
import { comparedOf, lastTree, pagesWithCode, readProduct, toRepair, type ReadProduct, type ToRepair } from './reading-tree.ts'
import { givenModel } from './step-models.ts'
import { readRepositories, readRun } from './store.ts'
import { keptAnswer, sourceKey, type KeyMeaning, type NamedSource } from './tree-findings.ts'
import { toldProduct } from './written-before.ts'

export const READING_KINDS = { part: 'read_product', tree: 'product_tree' } as const
export type ReadingStep = keyof typeof READING_KINDS
export const stepOf = (kind: ReadingRow['kind']): ReadingStep => (kind === 'tree' || kind === 'repair' ? 'tree' : 'part')

interface ReadingReport extends Record<string, unknown> {
  kind: (typeof READING_KINDS)[ReadingStep]
  runId: string
  counts: { items: number; found?: number }
}

/** What `onResult` needs from the time the prompt was made. */
interface Asked {
  readingId: string
  /** Of a part: what its keys stand for, and the text behind each, to look for the words that its reader copies. */
  meaning: Map<string, KeyMeaning>
  texts: Map<string, string>
  /** Of the tree: what was asked, and of which pages. */
  product: ReadProduct | null
  pages: string[]
  repair: ToRepair | null
  /** Of a comparison. */
  compared: ComparedFeature[]
}

/** How much the models of these jobs think. */
const THINKING = 'off'

export function readingKind(step: ReadingStep, envOf: () => ReadingEnv): AgentJobKind {
  const kind = READING_KINDS[step]
  return {
    kind,
    automatable: false,
    modelOf: async (tx, job) => givenModel(tx, job.projectId, (await readingOfJob(tx, job.id))?.model),

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (input.source !== 'automation' || !input.productReading) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, 'document.edit', { projectId: input.projectId })
      const { runId, items } = input.productReading
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind, runId, counts: { items } } satisfies ReadingReport }
    },

    async buildRequest(tx, job, { modelWords }) {
      const env = envOf()
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      const mine = await readingOfJob(tx, job.id)
      const run = mine && (await readRun(tx, mine.runId))
      if (!mine || !run || run.endedAt !== null) throw new AgentJobTargetGone('run_ended')
      const { language } = await projectWritingStandard(tx, projectId)
      const name = EARS_LANGUAGES[language].englishName
      const context: Asked = { readingId: mine.id, meaning: new Map(), texts: new Map(), product: null, pages: [], repair: null, compared: [] }
      const readings = await readReadings(tx, run.id)
      const names = new Map((await readRepositories(tx, run.id)).map((r) => [r.id, r.fullName]))

      if (step === 'tree') {
        const product = await toldProduct(tx, run, readings, readProduct(readings, names))
        context.product = product
        if (mine.kind === 'repair') {
          const tree = lastTree(readings)
          context.repair = toRepair(readings, product, readings.filter((r) => r.kind === 'repair' && r.position <= mine.position).length)
          if (!tree || !context.repair) throw new AgentJobTargetGone('nothing_to_ask')
          return { prompt: buildTreeRepairPrompt({ tree, ...context.repair, isNew: product.isNew, language: name }), context, noFiles: true, thinking: THINKING }
        }
        const pages = mine.part.pages ?? []
        context.pages = pages.map((p) => p.key)
        const prompt = product.isNew
          ? buildNewTreePrompt({ findings: product.findings, pages, language: name })
          : buildTreePrompt({ findings: product.findings, pages, folders: product.folders, repositories: product.repositories.map((r) => names.get(r.repositoryId) ?? ''), language: name })
        return { prompt, context, noFiles: true, thinking: THINKING }
      }

      if (mine.kind === 'compare') {
        const tree = lastTree(readings)
        const product = readProduct(readings, names)
        const codes = mine.part.features ?? []
        const pages = product.isNew ? [] : pagesWithCode(readings)
        const required = await requiredByPages(tx, pages.filter((p) => codes.includes(p.feature)), pages.length)
        context.compared = tree ? comparedOf(tree, product, codes, required) : []
        if (context.compared.length === 0) throw new AgentJobTargetGone('nothing_to_ask')
        const model = mine.model ? null : await quickModelOf(tx, projectId, modelWords)
        return { prompt: buildComparePrompt({ features: context.compared, isNew: product.isNew, language: name }), context, noFiles: true, thinking: THINKING, ...(model ? { model } : {}) }
      }

      const parts = readings.filter((r) => r.kind === 'code' || r.kind === 'documents')
      const place = { part: parts.findIndex((r) => r.id === mine.id) + 1, of: parts.length, language: name, repositories: new Set(parts.flatMap((r) => r.repositoryId ?? [])).size }
      const repositories = await codeRepositories(tx, projectId)
      if (mine.kind === 'documents') {
        const pieces = mine.part.pieces ?? []
        // read in the name of the person, and for the model of the job: the dispatcher says both
        const texts = await knowledgeTexts(tx, pieces)
        const isNew = parts.every((r) => r.kind === 'documents')
        if (isNew) for (const w of await writtenForProduct(tx, { userId: requestedBy, projectId }, pieces)) texts.set(sourceKey(w.source), { text: w.text, counts: '', date: w.date })
        const commits = new Map((await readRepositories(tx, run.id)).map((r) => [r.id, r.commitSha]))
        return {
          prompt: '',
          context,
          noFiles: true,
          thinking: THINKING,
          prepare: () => fromHosts(env, async () => {
            const files = new PartFiles(env, orgId, repositories, await readable(env, orgId, projectId, requestedBy))
            for (const p of pieces) {
              const key = sourceKey(p)
              if (p.kind === 'repository' && !texts.has(key)) texts.set(key, { text: (await files.textOf(p.id, commits.get(p.id) ?? null, p.title)) ?? '', counts: '', date: null })
            }
            const items = documentItems(pieces, texts, context.meaning, { withDays: isNew })
            for (const i of items) context.texts.set(i.key, i.text)
            // every document was deleted or closed meanwhile
            if (items.length === 0) throw new AgentJobTargetGone('documents_gone')
            return isNew ? buildReadPlanPrompt({ ...place, items }) : buildReadPartPrompt({ ...place, kind: 'documents', items })
          }),
        }
      }
      const model = mine.model ? null : await quickModelOf(tx, projectId, modelWords)
      return {
        prompt: '',
        context,
        noFiles: true,
        thinking: THINKING,
        ...(model ? { model } : {}),
        // the host is asked outside of the transaction
        prepare: () => fromHosts(env, async () => {
          const files = new PartFiles(env, orgId, repositories, await readable(env, orgId, projectId, requestedBy))
          const why = files.whyNot(mine.repositoryId!)
          if (why) throw new AgentJobTargetGone(why)
          const items = await files.items(mine, context.meaning, context.texts)
          return buildReadPartPrompt({ ...place, kind: 'code', items, withTests: (mine.part.files ?? []).some(isTestPath) })
        }),
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const asked = raw as Asked
      const { orgId } = job
      const keep = (): Promise<ReadingAnswer | 'gone' | null> => env.db.withOrg(
        orgId,
        async (tx): Promise<ReadingAnswer | 'gone' | null> => {
          const mine = await readingOfJob(tx, job.id)
          const run = mine && (await readRun(tx, mine.runId, { lock: true }))
          // the answer of a run that was paused counts: it is paid for. One that a person stopped needs none
          const now = run && run.endedAt === null ? await readingOfJob(tx, job.id) : null
          if (now?.state === 'done') return now.answer
          if (now?.state !== 'running') return 'gone'
          const said = await answerOf(tx, now, asked, result.reply)
          if (said) await writeReading(tx, { ...now, answer: said, state: 'done', error: null, endedAt: new Date(env.now()) })
          return said
        },
        { name: 'specs.recovery.keep_reading' },
      )
      // it is paid for: a database that is away for a moment is asked again
      const answer = await throughOutage(keep, { onAway: (err) => env.logger.warn('Recovery run: the database did not answer; what a reader found is stored again', { event: 'specs.recovery.reading_db_away', job_id: job.id, reason: err.reason, query: err.queryName }) })
      if (answer === 'gone') return { error: 'canceled', status: 'canceled' }
      if (!answer) return { error: 'no_verdict', detail: 'no_product_block' }
      const found = answer.findings?.length ?? answer.tree?.features.length ?? Object.values(answer.differs ?? {}).flat().length
      await saveReport(jobs, job, (r) => ({ ...r, counts: { ...(r as ReadingReport).counts, found } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}

async function answerOf(tx: OrgTx, mine: ReadingRow, asked: Asked, reply: string): Promise<ReadingAnswer | null> {
  if (mine.kind === 'code' || mine.kind === 'documents') {
    const said = parsePartReply(reply, mine.kind, [...asked.meaning.keys()])
    if (!said) return null
    const orders = keptOrders(said, asked.meaning, asked.texts)
    return { findings: keptAnswer(said, asked.meaning), ...(orders.length > 0 ? { orders } : {}) }
  }
  if (mine.kind === 'tree') {
    const known = { findings: asked.product!.findings, pages: asked.pages }
    const tree = asked.product!.isNew ? parseNewTreeReply(reply, known) : parseTreeReply(reply, known)
    return tree && { tree }
  }
  if (mine.kind === 'compare') {
    const differs = parseCompareReply(reply, asked.compared)
    return differs && { differs }
  }
  const before = lastTree(await readReadings(tx, mine.runId))
  const tree = before && asked.repair && repairTree(reply, before, asked.repair)
  return tree && { tree }
}

/** A host that limits its calls says when it answers again, and the job waits for that. */
async function fromHosts(env: ReadingEnv, read: () => Promise<string>): Promise<string> {
  try {
    return await read()
  } catch (err) {
    const { retry } = err instanceof AgentJobTargetGone ? { retry: null } : failureOf(err, env.now())
    if (retry instanceof Date) throw new RetryJobAt(retry, 'The Git host limits calls')
    throw err
  }
}

const readable = async (env: ReadingEnv, orgId: string, projectId: string, userId: string): Promise<ReadonlySet<string> | null> => (await env.personScope({ orgId, projectId, userId }))?.readable ?? null

/** A file of which nobody said how far it counts. */
const NOTHING_SAID: ToldSource = { kind: 'file' }

/** A document as a reader gets it. */
export interface DocumentText {
  text: string
  /** How far it counts, where somebody said so. */
  counts: string
  /** The day it is from, as far as it says it. */
  date: string | null
}
/** Of a text, enough to find the day that it says. */
const BEGIN_CHARS = 600

/** The texts of the files of Knowledge in these pieces, those that the person, everybody else and the model may still have, and how far each counts (SOU-1). */
async function knowledgeTexts(tx: OrgTx, pieces: readonly DocumentPiece[]): Promise<Map<string, DocumentText>> {
  const out = new Map<string, DocumentText>()
  const open = await openSources(tx, [...new Set(pieces.flatMap((p) => (p.kind === 'knowledge' ? [p.id] : [])))])
  const told = await toldOfFiles(tx, [...open.keys()])
  const today = new Date().toISOString().slice(0, 10)
  for (const [id, { title }] of open) {
    const counts = countsAs(told.get(id)?.told ?? NOTHING_SAID)
    const text = redactSecretsInText((await knowledgeFileText(tx, id))?.markdown ?? '')
    out.set(id, { text, counts: counts === countsAs(NOTHING_SAID) ? '' : counts, date: writtenDay(title, text.slice(0, BEGIN_CHARS), today) })
  }
  return out
}

/**
 * The pieces as the prompt shows them, each with how far it counts where somebody said so, and `withDays` with the day it is from. One that has
 * no text any more is not shown. `texts`: by `sourceKey`.
 */
export function documentItems(pieces: readonly DocumentPiece[], texts: ReadonlyMap<string, DocumentText>, meaning: Map<string, KeyMeaning>, { withDays = false }: { withDays?: boolean } = {}): PartItem[] {
  const items: PartItem[] = []
  for (const p of pieces) {
    const { text: whole, counts, date } = texts.get(sourceKey(p)) ?? { text: '', counts: '', date: null }
    const text = whole.slice(p.from, p.isLast ? undefined : p.to)
    if (text.trim() === '') continue
    const key = `D${items.length + 1}`
    const day = withDays ? date : null
    meaning.set(key, { kind: p.kind, id: p.id, title: p.title, ...(day ? { date: day } : {}) } satisfies NamedSource)
    const name = p.from > 0 ? `${p.title}, from character ${p.from + 1}` : text.length < whole.length ? `${p.title}, its beginning` : p.title
    items.push({ key, name: [name, ...[counts, day].filter(Boolean).map((x) => `(${x})`)].join(' '), text })
  }
  return items
}

/** The files of the project's repositories, as an agent may read them for a person. */
class PartFiles {
  private readonly byId: Map<string, CodeRepository>
  private readonly slot = atMost(READS_AT_ONCE)
  /** What each repository keeps from agents, asked once. */
  private readonly hides = new Map<string, Promise<HiddenFromAgent>>()

  constructor(
    private readonly env: ReadingEnv,
    private readonly orgId: string,
    repositories: readonly CodeRepository[],
    /** The Git repositories (their ids in small letters) that the person may open; null: all. */
    private readonly mayRead: ReadonlySet<string> | null,
  ) {
    this.byId = new Map(repositories.map((r) => [r.id, r]))
  }

  whyNot(repositoryId: string): 'repository_removed' | 'no_access' | null {
    const repo = this.byId.get(repositoryId)
    if (!repo || repo.silent) return 'repository_removed'
    return this.mayRead !== null && !this.mayRead.has(repo.gitRepositoryId.toLowerCase()) ? 'no_access' : null
  }

  /** The text of a file at a commit; null: there is none that an agent may read. A host that does not answer throws. */
  async textOf(repositoryId: string, commitSha: string | null, path: string): Promise<string | null> {
    if (commitSha === null || this.whyNot(repositoryId)) return null
    const repo = this.byId.get(repositoryId)!
    const host = this.env.evidence.host(this.orgId, repo)
    const ref = { orgId: this.orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
    const hides = this.hides.get(repo.id) ?? this.env.hidden(host, ref, repo)
    this.hides.set(repo.id, hides)
    if ((await hides)(path)) return null
    const got = await this.slot(() => host.readFileAt(ref, commitSha, path, CODE_FILE_MAX_BYTES))
    const text = got?.bytes ? codeFileText(path, got.bytes, repo.codePage) : null
    return text === null ? null : redactSecretsInText(text)
  }

  /** The files of a part. Each has its key, also one without a text: it has a place in the tree all the same. `whole`: gets the text of each. */
  async items(reading: ReadingRow, meaning: Map<string, KeyMeaning>, whole: Map<string, string>): Promise<PartItem[]> {
    const paths = reading.part.files ?? []
    const texts = await Promise.all(paths.map((path) => this.textOf(reading.repositoryId!, reading.commitSha, path)))
    return paths.map((path, i): PartItem => {
      const key = `F${i + 1}`
      meaning.set(key, path)
      const text = texts[i]
      if (text === null || text === undefined) return { key, name: path, text: '(no text that can be shown)' }
      const isWhole = reading.part.isWhole === true && text.length <= READ_LIMITS.wholeFileChars
      whole.set(key, text)
      if (isWhole) return { key, name: path, text }
      // what an outline does not show could speak to an agent, and nobody would know
      const speaks = linesToAgents(text).map((l) => `${l.line}: ${l.words}`)
      return { key, name: path, text: [fileOutline(path, text, READ_LIMITS.outlineChars), ...(speaks.length > 0 ? ['Lines of it that may speak to an agent:', ...speaks] : [])].join('\n'), isCut: true }
    })
  }
}
