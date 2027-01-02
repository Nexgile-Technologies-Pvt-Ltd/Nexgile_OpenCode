/**
 * RPO-7.2: what an answer that works on a long recovery run gets, in place of what turns.ts `prepare` reads for a
 * person's question: the Reverse engineering skill (the project's copy, else the one of this release), the places of its
 * area, and the run's common list, all as data but the skill (recovery/prompt.ts). It gets neither the project's
 * documents nor another area's chat, and its runner lets it read only the places of its area (`reads`). A run that reads what people
 * wrote (SOU-1) also gets the list of these files and tickets with the rules for them (recovery/sources.ts, source-lines.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, RECOVERY_LIMITS } from '@nexgile/platform-client'
import { agentChatFeatureTemplateLines, agentChatLanguageLines, agentChatRulesLines, type AgentChatPromptRuleSkill, type AgentChatPromptChosenSkill, type AgentChatTurnMessage, type AgentChatWriteLimits } from '@nexgile/shared/specs/agent-chat-prompt'
import { SPEC_AGENT_CHAT_PROMPT_MAX_CHARS, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { designPageScope, designPageTemplateLines, type SystemPageKind } from '@nexgile/spec-model/design-pages'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { featureTemplateLines } from '@nexgile/spec-model/feature-template'
import { skillRuleActionOfKind } from '@nexgile/spec-model/skills'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { noteFiles } from '../../knowledge/labels/kept.ts'
import { shippedSkillOf } from '../builtin-skills.ts'
import { CODE_SORTS_FLAG } from '../code-sorts/events.ts'
import { technicalCode, type TechnicalFile } from '../code-sorts/store.ts'
import { projectRepositories } from '../design-docs/coverage.ts'
import { buildMap } from '../design-map/build.ts'
import { answersOf, boxesOfParts } from '../design-map/from-code/propose.ts'
import { readMap } from '../design-map/read.ts'
import { placesInTree } from '../feature-designs/in-tree.ts'
import { FULL_DEPTH_FLAG, fullDepthOf } from '../full-depth.ts'
import { promptPages } from '../recovery/branch-pages.ts'
import { branchLines, branchPrompt } from '../recovery/branch-prompt.ts'
import { keptFeatures } from '../recovery/cut.ts'
import { decidedLines, decidedSince } from '../recovery/decided.ts'
import { designsPromptLines, type DesignsPrompt } from '../recovery/designs-prompt.ts'
import { areaOfDesigns, featuresToDesign, headingsOfDesign, isDesigned } from '../recovery/feature-designs.ts'
import { decidedIn, featureAddress, isOfSystem, isUnwritten, liveDesign, pagesOfDesign, proposedPage } from '../recovery/page-docs.ts'
import { pagePromptLines, type PagePrompt } from '../recovery/page-prompt.ts'
import { newProductLines } from '../recovery/new-product-lines.ts'
import { AREA_WITHOUT_TOOLS, areaPromptLines, fitting, mergePromptLines, TECHNICAL_CHARS, technicalLine, type AreaPrompt, type ListedDocument, type MergeCandidate } from '../recovery/prompt.ts'
import { areaFinder } from '../recovery/plan.ts'
import { mapFor, mapPromptLines, systemLines } from '../recovery/run-map.ts'
import { sourcesPromptLines, type SourcesPrompt } from '../recovery/source-lines.ts'
import { leftToRead } from '../recovery/source-state.ts'
import { noteRunRead } from '../recovery/source-store.ts'
import { featuresElsewhere, pagesToCompare, PAGES_CHARS, speakingTickets, textsToCompare } from '../recovery/compare.ts'
import { earlierToCompare } from '../recovery/compare-earlier.ts'
import { sourcesOfArea } from '../recovery/sources.ts'
import { readArea, readAreas, readRunMap, type AreaPage, type AreaRow } from '../recovery/store.ts'
import { readFeatures } from '../recovery/tree-store.ts'
import { readDocuments, readJobs, type RecoveryTurn } from '../recovery/work-store.ts'
import { featureTemplateOf, projectTemplateText, projectWritingStandard } from '../templates.ts'
import { UNUSED_CODE_FLAG, unusedFiles } from '../unused-code/service.ts'
import { uuidArray } from '../work-items/rules.ts'
import { askedText } from './asked.ts'
import type { AgentChatEnv } from './service.ts'
import { ruleForPrompt, rulesWithText } from './rules-with-text.ts'
import { ruleSkillsOf, type SkillRead } from './skill-rules.ts'
import { projectSkill, promptChosenSkill, skillWords } from './skills.ts'
import type { AgentChatMessageRow } from './store.ts'
import { agentChatTurnPrompts, type AgentChatTurnBase } from './turn-prompt.ts'

export const RECOVERY_SKILL_SOURCE = 'builtin/reverse-engineering'
/** Features of the project that the common list has at most. */
const PROJECT_FEATURES = 2_000

async function recoverySkill(tx: OrgTx, projectId: string, fullDepth: boolean): Promise<{ words: AgentChatPromptChosenSkill; ownId: string | null }> {
  const [copy] = await tx.named('specs.recovery.skill')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'skill' and skill_source = ${RECOVERY_SKILL_SOURCE} and deleted_at is null
    order by created_at, id limit 1`
  const own = copy ? await projectSkill(tx, projectId, { id: copy.id }) : null
  if (own) return { words: promptChosenSkill(own, fullDepth), ownId: own.id }
  const shipped = shippedSkillOf(RECOVERY_SKILL_SOURCE)!
  return { words: { id: shipped.source, name: shipped.name, title: shipped.title, instructions: skillWords(shipped, fullDepth) }, ownId: null }
}

/**
 * The common list as an area reads it: its own documents, then the project's features, then those of the other areas,
 * the nearest in the order of the run first (the plan has the places of a repository next to each other).
 */
async function commonList(tx: OrgTx, work: RecoveryTurn): Promise<ListedDocument[]> {
  const project = await tx.named('specs.recovery.project_features')<Omit<ListedDocument, 'of' | 'kind'>>`
    select d.name, d.title, p.name as parent from spec_documents d left join spec_documents p on p.org_id = d.org_id and p.id = d.parent_id and p.deleted_at is null
    where d.org_id = ${tx.orgId} and d.project_id = ${work.projectId} and d.kind = 'feature' and d.deleted_at is null and d.spec_id is null order by d.name limit ${PROJECT_FEATURES}`
  const documents = await readDocuments(tx, work.runId)
  const position = new Map((await readAreas(tx, work.runId)).map((a) => [a.id, a.position]))
  const here = position.get(work.area!.id) ?? 0
  const away = (areaId: string) => Math.abs((position.get(areaId) ?? 0) - here)
  const own = documents.filter((d) => d.areaId === work.area!.id)
  const others = documents.filter((d) => d.areaId !== work.area!.id).sort((a, b) => away(a.areaId) - away(b.areaId))
  const created = new Set(project.map((d) => d.name))
  const item = (of: ListedDocument['of']) => ({ kind, name, title, parent }: Omit<ListedDocument, 'of'>): ListedDocument => ({ kind, name, title, parent, of })
  return [
    ...own.map(item('this_area')),
    ...project.filter((d) => !own.some((o) => o.name === d.name)).map((d) => item('project')({ kind: 'feature', ...d })),
    ...others.filter((d) => !created.has(d.name)).map(item('another_area')),
  ]
}

/** The features of a run, each with the place of its area. */
export async function mergeCandidates(tx: OrgTx, runId: string): Promise<MergeCandidate[]> {
  const areas = new Map((await readAreas(tx, runId)).map((a) => [a.id, a]))
  return (await readDocuments(tx, runId)).filter((d) => d.kind === 'feature').map(({ name, title, parent, areaId }) => ({ name, title, parent, areaId, place: `${areas.get(areaId)?.repositoryName ?? ''}: ${areas.get(areaId)?.name ?? ''}` }))
}

/** The files of an area that the run leaves out as probably unused, by what is known now: a file that somebody put back meanwhile is read. */
async function unusedOf(env: Pick<AgentChatEnv, 'flagEnabled'>, tx: OrgTx, work: RecoveryTurn, userId: string): Promise<string[]> {
  const { area } = work
  if (!area?.repositoryId || work.withUnused || !env.flagEnabled(UNUSED_CODE_FLAG, { orgId: tx.orgId, userId })) return []
  const isHere = areaFinder([area])
  return (await unusedFiles(tx, work.projectId, area.repositoryId)).filter((path) => isHere(path) !== null)
}

/** What of an area's code only serves the machine, by what is known now; not of the files that the run leaves out anyway. */
async function technicalOf(env: Pick<AgentChatEnv, 'flagEnabled'>, tx: OrgTx, area: Pick<AreaRow, 'id' | 'repositoryId' | 'repositoryName' | 'name' | 'paths' | 'files'> | null, userId: string, unused: readonly string[]): Promise<TechnicalFile[]> {
  if (!area?.repositoryId || !env.flagEnabled(CODE_SORTS_FLAG, { orgId: tx.orgId, userId })) return []
  const [isHere, leftOut] = [areaFinder([area]), new Set(unused)]
  return technicalCode(tx, area.repositoryId, (path) => isHere(path) !== null && !leftOut.has(path))
}

/** What an answer is told of the branch it writes (WHL-1), with what is there of each page by now (WHL-3); undefined: its area is a part of the code. */
async function linesOfBranch(tx: OrgTx, work: RecoveryTurn): Promise<string[] | undefined> {
  const branch = work.area?.branch
  if (!branch) return undefined
  // what a person left out of the tree is in no word of the prompt, also not as the one above
  const rows = keptFeatures(await readFeatures(tx, work.runId))
  return branchLines(branchPrompt(branch, rows, work.area!.repositoryId, await promptPages(tx, { id: work.runId, projectId: work.projectId, isNew: work.isNew })))
}

export interface RecoveryPromptInput {
  work: RecoveryTurn
  /** Whom the answer works for. */
  userId: string
  /** The answer itself. */
  messageId: string
  base: Pick<AgentChatTurnBase, 'project' | 'today' | 'timeZone'>
  /** Every message of the chat before this answer, the question last. */
  messages: AgentChatMessageRow[]
  /** The repositories that the workspace keeps, and those it opens on demand, as the person may read them. */
  repositoryNames: readonly string[]
  readingNames: readonly string[]
  several: boolean
  writes: boolean
  questions: boolean
  securityFindings: boolean
  /** DPH-2: the features it writes start with the project's template (`specs.full_depth`). DPH-4: and follow its rules for requirements in full depth. */
  fullDepth: boolean
  /** SSK-2.2: writes are held to the skills tied to them. */
  rules: boolean
  /** SOU-1: what the switches leave of what people wrote. */
  sources: SourceSwitches
  maxChars: number
}

/** SOU-1: what of Knowledge and of the copied tickets the tools of an answer can read. */
export interface SourceSwitches {
  knowledge: boolean
  tickets: boolean
  outline: boolean
  trust: boolean
  validity: boolean
  twoWays: boolean
}

export interface RecoveryTurnPrompts {
  base: Pick<AgentChatTurnBase, 'project' | 'today' | 'timeZone'>
  repositories: Pick<AgentChatTurnBase, 'repositories' | 'repositoriesOnDemand'>
  /** The language of the project's documents, as its writing standard says it. */
  language: SpecLanguage
  messages: AgentChatTurnMessage[]
  writeLimits: AgentChatWriteLimits
  writes: boolean
  questions: boolean
  securityFindings: boolean
  /** DPH-2: what the page of a feature starts with (`featureTemplateLines`), behind what it is told. */
  featureTemplate?: readonly string[]
  /** DPH-4: the project's rules for requirements, with its list of cases: what the answer writes on the page of a feature is held to them. */
  rules?: readonly AgentChatPromptRuleSkill[]
  /** What the answer is told (recovery/prompt.ts); `continued`: its session holds the chat already. */
  lines(continued: boolean): string[]
  maxChars: number
}

/** The prompts of an answer that works on a run: its own lines, and nothing else of the project. Pure. */
export function recoveryTurnPrompts(o: RecoveryTurnPrompts) {
  const template = agentChatFeatureTemplateLines(o.featureTemplate ?? [])
  const language = agentChatLanguageLines({ project: o.language, document: null, featureTemplate: template.length > 0 })
  const rules = agentChatRulesLines(o.rules ?? [], { documentKind: 'feature', toolsAvailable: true, ofRun: true }).lines
  return agentChatTurnPrompts({
    base: { ...o.base, ...o.repositories, context: null, documents: [], knowledgeAvailable: false, attachmentsAvailable: false, skills: [], writingRules: [], webSearch: 'off', feedbackAvailable: false, securityFindingsAvailable: o.securityFindings },
    writes: o.writes,
    writeLimits: o.writeLimits,
    questions: o.questions,
    testCases: false,
    itemChanges: false,
    messages: o.messages,
    skill: () => [...language, ...rules, ...o.lines(false), ...template],
    followUpSkill: [...language, ...rules, ...o.lines(true), ...template],
    references: () => [],
    contextNow: null,
    maxChars: Math.min(o.maxChars, SPEC_AGENT_CHAT_PROMPT_MAX_CHARS),
  })
}

type RecoveryPrompt = Pick<SpecAgentChatRequest, 'prompt' | 'promptWithoutTools' | 'followUp' | 'workingDirectory' | 'repositories' | 'reads'> & {
  /** The project's own copy of the skill it works by. */
  skillId?: string | null
  /** The rules whose whole text is in its prompt: the answer has read them. */
  skillReads?: SkillRead[]
}

type PromptsOf = (o: { writes: boolean; questions: boolean; repositories: Pick<AgentChatTurnBase, 'repositories' | 'repositoriesOnDemand'>; lines: (continued: boolean) => string[] }) => Pick<SpecAgentChatRequest, 'prompt' | 'promptWithoutTools' | 'followUp'>

/** DGN-1: the answer that looks for the parts which no build file shows reads all of the project's code that its person may open, and writes nothing. */
async function mapPrompt(env: AgentChatEnv, tx: OrgTx, { work, repositoryNames, readingNames }: RecoveryPromptInput, prompts: PromptsOf): Promise<RecoveryPrompt | null> {
  const found = await readRunMap(tx, work.runId)
  if (found?.state !== 'found') return null
  // a fork of another one of the project's has the same parts (RPO-15)
  const own = new Set((await projectRepositories(tx, work.projectId)).filter((r) => !r.forkOf).map((r) => r.fullName.toLowerCase()))
  const [repositories, onDemand] = [repositoryNames, readingNames].map((names) => names.filter((n) => own.has(n.toLowerCase()))) as [string[], string[]]
  if (repositories.length + onDemand.length === 0) return null
  const map = mapFor(found, [...repositories, ...onDemand])
  const now = buildMap(await readMap(tx, work.projectId, { integrations: env.flagEnabled('specs.integration_sheets', { orgId: tx.orgId }), oddities: false }))
  const boxes = boxesOfParts(map.parts, now)
  const taken = new Set(boxes.values())
  const { rejectedNames } = await answersOf(tx, work.projectId)
  const lines = mapPromptLines({
    // by the names that the map has for them, which people may have given
    map: { broken: map.broken, parts: map.parts.map((p) => ({ ...p, name: boxes.get(p.key)?.name ?? p.name })) },
    known: now.boxes.filter((b) => b.level === 'part' && !taken.has(b)).map((b) => b.name),
    rejected: rejectedNames,
    repositories,
    onDemand,
  })
  return { ...prompts({ writes: false, questions: false, repositories: { repositories, ...(onDemand.length > 0 ? { repositoriesOnDemand: onDemand } : {}) }, lines: () => lines }), workingDirectory: REPOSITORY_MOUNT_ROOT, repositories }
}

const overlaps = (a: string, b: string) => a === '' || b === '' || a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
const plainPlace = (path: string) => path.replace(/\/?\*?$/, '')

/** The features that a page can link to: those that the run found in the code of the page first, then the others of the run and of the project. */
async function featuresFor(tx: OrgTx, work: RecoveryTurn, places: readonly string[]): Promise<PagePrompt['features']> {
  const areas = new Map((await readAreas(tx, work.runId, { codeOnly: true })).map((a) => [a.id, a]))
  const own = places.map((p) => ({ repository: p.split('//')[0]!.toLowerCase(), path: plainPlace(p.split('//').slice(1).join('//')) }))
  const isHere = (areaId: string) => {
    const area = areas.get(areaId)
    const code = area && [area, ...(area.branch?.others ?? [])]
    return code !== undefined && own.some((o) => code.some((c) => o.repository === c.repositoryName.toLowerCase() && c.paths.some((x) => overlaps(plainPlace(x.path), o.path))))
  }
  const proposed = (await readDocuments(tx, work.runId)).filter((d) => d.kind === 'feature').map((d) => ({ name: d.name, title: d.title, isHere: isHere(d.areaId) }))
  const names = new Set(proposed.map((d) => d.name))
  const there = await tx.named('specs.recovery.page_features')<{ name: string; title: string }>`
    select name, title from spec_documents where org_id = ${tx.orgId} and project_id = ${work.projectId} and kind = 'feature' and spec_id is null and name is not null and deleted_at is null and retired_at is null order by name limit ${PROJECT_FEATURES}`
  return [...proposed.filter((d) => d.isHere), ...proposed.filter((d) => !d.isHere), ...there.filter((d) => !names.has(d.name)).map((d) => ({ ...d, isHere: false }))].map((d) => ({ title: d.title, address: featureAddress(d.name), isHere: d.isHere }))
}

/** DGN-2, DGN-3: what an answer about how the system is built may read: every repository of the project that its person may open, the one of its row first. A fork of another one has the same parts (RPO-15). */
async function repositoriesToRead(tx: OrgTx, { work, repositoryNames, readingNames }: RecoveryPromptInput): Promise<{ repositories: string[]; onDemand: string[]; isOwn: (name: string) => boolean }> {
  const own = work.area!.repositoryName.toLowerCase()
  const isOwn = (name: string) => name.toLowerCase() === own
  const isRead = new Set((await projectRepositories(tx, work.projectId)).filter((r) => !r.forkOf || isOwn(r.fullName)).map((r) => r.fullName.toLowerCase()))
  const of = (names: readonly string[]) => names.filter((n) => isRead.has(n.toLowerCase())).toSorted((a, b) => Number(isOwn(b)) - Number(isOwn(a)))
  return { repositories: of(repositoryNames), onDemand: of(readingNames), isOwn }
}

/** The places of a row, `owner/name//path`, as far as the person may read them. */
const placesOfRow = (area: { repositoryName: string; paths: ReadonlyArray<{ path: string }> }, readable: readonly string[]): string[] => {
  const mayRead = new Set(readable.map((n) => n.toLowerCase()))
  return area.paths.map((x) => (x.path.includes('//') ? x.path : `${area.repositoryName}//${x.path === '/' ? '' : x.path}`)).filter((x) => mayRead.has(x.split('//')[0]!.toLowerCase()))
}

/** What the answers of an area asked, as far as nobody answered. */
async function askedOfArea(tx: OrgTx, runId: string, areaId: string): Promise<string[]> {
  const ids = (await readJobs(tx, runId, { areaId, state: 'done' })).map((j) => j.messageId)
  const rows = await tx.named('specs.recovery.area_questions')<{ questions: { questions?: Array<{ text?: string }> } | Array<{ text?: string }> | null }>`
    select m.questions from spec_agent_chat_messages m
    where m.org_id = ${tx.orgId} and m.id = any(${uuidArray(ids)}::uuid[]) and m.questions is not null
      and not exists (select 1 from spec_agent_chat_messages a where a.org_id = m.org_id and a.chat_id = m.chat_id and a.role = 'user' and a.seq > m.seq)
    order by m.created_at, m.id`
  return rows.flatMap(({ questions }) => (Array.isArray(questions) ? questions : (questions?.questions ?? [])).flatMap((q) => (typeof q.text === 'string' ? [q.text] : [])))
}

/** DGN-3: the answer that writes the designs of an area's features: what is open of each first, then what it says; null when the code of its area is not among what its person may open, or nothing is left to write. */
async function designsPrompt(env: AgentChatEnv, tx: OrgTx, input: RecoveryPromptInput, language: SpecLanguage, prompts: PromptsOf): Promise<RecoveryPrompt | null> {
  const { work } = input
  const row = work.area!
  const { repositories, onDemand, isOwn } = work.isNew ? { repositories: [], onDemand: [], isOwn: () => false } : await repositoriesToRead(tx, input)
  const readable = [...repositories, ...onDemand]
  const from = await readArea(tx, work.runId, areaOfDesigns(row.page!.key)!)
  if (!from || !(work.isNew || readable.some(isOwn))) return null
  const all = await featuresToDesign(tx, { runId: work.runId, projectId: work.projectId, userId: input.userId, isNew: work.isNew }, { id: row.id, key: row.page!.key })
  const headings = await headingsOfDesign(tx, work.projectId, work.isNew)
  // a design that people wrote is compared with the code; one that this run proposed whole is done
  const own = all.filter((f) => (f.design.doc && !isUnwritten(f.design.doc.markdown)) || !isDesigned(f, headings))
  const found = await readRunMap(tx, work.runId)
  const template = await projectTemplateText(tx, work.projectId, 'system-design-feature')
  const documents = await readDocuments(tx, work.runId)
  const isHere = new Set(own.map((f) => f.address))
  const tree = await placesInTree(tx, work.projectId, documents)
  const pageOf = ({ name, title }: { name: string; title: string }) => ({ title, address: featureAddress(name) })
  const p: DesignsPrompt = {
    isNew: work.isNew,
    area: from.name,
    places: placesOfRow(row, readable),
    features: await Promise.all(own.map(async (f) => ({
      title: f.title,
      address: f.address,
      markdown: f.markdown,
      above: tree.get(f.name)?.above ? pageOf(tree.get(f.name)!.above!) : null,
      parts: (tree.get(f.name)?.parts ?? []).map(pageOf),
      flags: f.flags,
      design: { name: f.design.name },
      existing: f.design.doc && { id: f.design.doc.id, markdown: f.design.doc.markdown, ...(await decidedIn(tx, f.design.doc.id)) },
      proposed: f.design.doc ? null : (f.design.proposed?.markdown ?? null),
    }))),
    repositories,
    onDemand,
    template: designPageTemplateLines('feature', language, template, work.isNew),
    system: found ? systemLines(mapFor(found, readable), { repository: row.repositoryName, places: row.paths.map((x) => x.path) }) : [],
    pages: (await pagesOfDesign(tx, work.runId, work.projectId, { texts: false })).filter((x) => x.isThere),
    others: (await featuresFor(tx, work, [])).filter((f) => !isHere.has(f.address)).map(({ title, address }) => ({ title, address, hasDesign: documents.some((d) => d.kind === 'system_design' && featureAddress(d.name.replace(/-design$/, '')) === address) })),
    asked: await askedOfArea(tx, work.runId, from.id),
    technical: work.isNew ? [] : fitting((await technicalOf(env, tx, from, input.userId, [])).map(technicalLine), TECHNICAL_CHARS).kept,
    questions: input.questions,
    ...(work.withSources ? { sources: { ...input.sources, ...(await sourcesOfArea(tx, env.retriever, { userId: input.userId, projectId: work.projectId, knowledge: input.sources.knowledge, tickets: input.sources.tickets }, row.words)) } } : {}),
  }
  // the words of these files are in its prompt, so they were read as if a tool had given them (TRC-9)
  await noteFiles(tx, { messageId: input.messageId }, { given: [...new Set(own.flatMap((f) => f.flags.flatMap((x) => x.fileIds)))] })
  const lines = designsPromptLines(p)
  return {
    ...prompts({ writes: input.writes, questions: input.questions, repositories: { repositories, ...(onDemand.length > 0 ? { repositoriesOnDemand: onDemand } : {}) }, lines: () => lines }),
    promptWithoutTools: AREA_WITHOUT_TOOLS,
    ...(work.isNew ? {} : { workingDirectory: REPOSITORY_MOUNT_ROOT, repositories: [...repositories, ...onDemand.filter(isOwn)] }),
  }
}

/** DGN-2: the answer that writes a page of the design reads all of the project's code that its person may open; null when its own is not among it. */
async function designPagePrompt(env: AgentChatEnv, tx: OrgTx, input: RecoveryPromptInput, page: AreaPage & { kind: SystemPageKind }, language: SpecLanguage, prompts: PromptsOf): Promise<RecoveryPrompt | null> {
  const { work, repositoryNames, readingNames } = input
  const area = work.area!
  const found = await readRunMap(tx, work.runId)
  if (!found) return null
  // the one that its code is in first
  const { repositories, onDemand, isOwn } = await repositoriesToRead(tx, input)
  const readable = [...repositories, ...onDemand]
  if (readable.length === 0 || (page.kind !== 'overview' && !readable.some(isOwn))) return null
  const map = mapFor(found, readable)
  const places = page.kind === 'overview' ? [] : placesOfRow(area, readable)
  const doc = await liveDesign(tx, work.projectId, page.name)
  const template = await projectTemplateText(tx, work.projectId, `system-design-${designPageScope(page.kind)}`)
  const pages = (await pagesOfDesign(tx, work.runId, work.projectId, { texts: page.kind === 'overview' })).filter((x) => x.id !== area.id)
  const p: PagePrompt = {
    kind: page.kind,
    title: doc?.title ?? area.name,
    existing: doc && { id: doc.id, markdown: doc.markdown, isNew: isUnwritten(doc.markdown), ...(await decidedIn(tx, doc.id)) },
    proposed: doc ? null : await proposedPage(tx, work.runId, area.id),
    places,
    repositories,
    onDemand,
    template: designPageTemplateLines(page.kind, language, template),
    system: systemLines(map, { repository: area.repositoryName, places: [], page: page.key }),
    features: await featuresFor(tx, work, places),
    pages: page.kind === 'overview' ? pages.map((x) => ({ ...x, isMissing: x.text === null })) : pages.filter((x) => x.isThere).map((x) => ({ ...x, isMissing: false })),
    gone: page.kind === 'overview' ? (found.gone ?? []).map((g) => g.title) : [],
    questions: input.questions,
    ...(work.withSources ? { sources: { ...input.sources, ...(await sourcesOfArea(tx, env.retriever, { userId: input.userId, projectId: work.projectId, knowledge: input.sources.knowledge, tickets: input.sources.tickets }, area.words)) } } : {}),
  }
  const lines = pagePromptLines(p)
  return {
    ...prompts({ writes: input.writes, questions: input.questions, repositories: { repositories, ...(onDemand.length > 0 ? { repositoriesOnDemand: onDemand } : {}) }, lines: () => lines }),
    // without the tools nothing it writes would be kept, so it does not read the system for nothing
    promptWithoutTools: AREA_WITHOUT_TOOLS,
    workingDirectory: REPOSITORY_MOUNT_ROOT,
    // the commit it read is reported for the repository of its part, also when it is opened first
    repositories: [...repositories, ...onDemand.filter(isOwn)],
  }
}

/** The prompts of the answer and what its runner lets it read; null: the area or its repository is gone, or the person may not read it. */
export async function recoveryPrompt(env: AgentChatEnv, tx: OrgTx, input: RecoveryPromptInput): Promise<RecoveryPrompt | null> {
  const { work, messages } = input
  const said: AgentChatTurnMessage[] = messages.map((m) => ({ role: m.role, text: askedText(m, messages) }))
  const { language } = await projectWritingStandard(tx, work.projectId)
  const writeLimits = { suggestions: env.config.chatSuggestionsPerTurn, documents: env.config.chatDocumentsPerTurn, comments: env.config.chatCommentsPerTurn, proposals: AGENT_CHAT_LIMITS.proposalsPerMessage, mentions: AGENT_CHAT_LIMITS.mentionsPerComment }
  const prompts = (o: { writes: boolean; questions: boolean; repositories: Pick<AgentChatTurnBase, 'repositories' | 'repositoriesOnDemand'>; featureTemplate?: readonly string[]; rules?: readonly AgentChatPromptRuleSkill[]; lines: (continued: boolean) => string[] }) =>
    recoveryTurnPrompts({ ...o, base: input.base, language, messages: said, writeLimits, securityFindings: input.securityFindings && !work.isNew, maxChars: input.maxChars })

  if (work.kind === 'merge') {
    const features = await mergeCandidates(tx, work.runId)
    // it reads no code at all: the list is all it judges by
    return { ...prompts({ writes: false, questions: false, repositories: { repositories: [] }, lines: () => mergePromptLines(features) }), reads: { places: [] } }
  }
  if (work.kind === 'map') return mapPrompt(env, tx, input, prompts)
  const on = input.sources
  const who = { userId: input.userId, projectId: work.projectId, knowledge: on.knowledge, tickets: on.tickets }
  if (work.kind === 'sources') {
    const rest = await leftToRead(tx, who, work.runId)
    const { texts: own, reads, left } = await textsToCompare(tx, who, work.runId)
    // before they are noted: a text is new when no answer of an earlier run compared it
    const earlier = await tx.readFilesAs({ userId: who.userId }, () => earlierToCompare(tx, work, { texts: own, reads }))
    const { texts } = earlier
    const { pages, more } = await pagesToCompare(tx, work.runId, texts, PAGES_CHARS - earlier.chars)
    // they are in its prompt, so they were read as if a tool had given them
    for (const { what, chars } of reads) await noteRunRead(tx, { runId: work.runId, areaId: null, messageId: input.messageId }, what, chars)
    await noteFiles(tx, { messageId: input.messageId }, { given: reads.flatMap(({ what }) => ('fileId' in what ? [what.fileId] : [])) })
    const isHere = new Set(texts.map((t) => ('file' in t ? t.file.id : `${t.ticket.trackerId}:${t.ticket.key}`)))
    const p: SourcesPrompt = {
      ...on,
      ...rest,
      files: rest.files.filter((f) => !isHere.has(f.id)),
      tickets: rest.tickets.filter((t) => !isHere.has(`${t.trackerId}:${t.key}`)),
      texts,
      left,
      pages: [...pages, ...earlier.pages],
      morePages: more,
      elsewhere: await featuresElsewhere(tx, work.runId, earlier.documents),
      speaking: await speakingTickets(tx, who, work.runId),
      features: await mergeCandidates(tx, work.runId),
      onDemand: input.readingNames,
    }
    return prompts({ writes: false, questions: false, repositories: { repositories: [...input.repositoryNames], ...(input.readingNames.length > 0 ? { repositoriesOnDemand: [...input.readingNames] } : {}) }, lines: () => sourcesPromptLines(p) })
  }
  const { area } = work
  if (!area) return null
  if (area.page) return isOfSystem(area.page) ? designPagePrompt(env, tx, input, area.page, language, prompts) : designsPrompt(env, tx, input, language, prompts)
  // the page of a feature has rules in full depth only (`skillRuleActionOfKind`)
  const rulesOfFeatures = async () => (input.fullDepth && input.rules ? rulesWithText(tx, { userId: input.userId, projectId: work.projectId }, await ruleSkillsOf(tx, work.projectId, true), skillRuleActionOfKind('feature', true), true) : [])
  const readsOf = (rules: Awaited<ReturnType<typeof rulesOfFeatures>>): SkillRead[] => {
    const whole = new Set(agentChatRulesLines(rules.map(ruleForPrompt), { documentKind: 'feature', toolsAvailable: true, ofRun: true }).included)
    return rules.filter((k) => whole.has(k.id)).map((k) => ({ id: k.id, revision: k.revision, cases: k.cases }))
  }
  const templateOfFeature = async () => (input.fullDepth ? { featureTemplate: featureTemplateLines((await featureTemplateOf(tx, work.projectId)).markdown) } : {})
  if (work.isNew) {
    // WHL-7: there is no code. What people wrote is all that its pages rest on
    const told = await newProductLines(tx, { work, userId: input.userId, language, sources: { ...on, ...(await sourcesOfArea(tx, env.retriever, who, area.words)) }, questions: input.questions })
    if (!told) return null
    const rules = told.isProduct ? [] : await rulesOfFeatures()
    return {
      skillReads: readsOf(rules),
      ...prompts({ writes: input.writes, questions: input.questions, repositories: { repositories: [] }, rules: rules.map(ruleForPrompt), ...(told.isProduct ? {} : await templateOfFeature()), lines: () => told.lines }),
      promptWithoutTools: AREA_WITHOUT_TOOLS,
      reads: { places: [] },
    }
  }
  const is = (name: string) => name.toLowerCase() === area.repositoryName.toLowerCase()
  const kept = input.repositoryNames.find(is)
  const onDemand = input.readingNames.find(is)
  const name = kept ?? onDemand
  if (!name) return null
  const unused = await unusedOf(env, tx, work, input.userId)
  const technical = await technicalOf(env, tx, area, input.userId, unused)
  const sources = work.withSources ? { ...on, ...(await sourcesOfArea(tx, env.retriever, who, area.words)) } : undefined
  const map = env.flagEnabled(FULL_DEPTH_FLAG, { orgId: tx.orgId, userId: input.userId }) ? await readRunMap(tx, work.runId) : null
  const system = map ? systemLines(mapFor(map, [...input.repositoryNames, ...input.readingNames]), { repository: area.repositoryName, places: area.paths.map((x) => x.path) }) : []
  const branch = await linesOfBranch(tx, work)
  const decided = branch ? decidedLines(await decidedSince(tx, work, input.userId, null), false) : []
  const p: AreaPrompt = { system, area, severalRepositories: input.several, onDemand: kept === undefined, questions: input.questions, unused, technical, list: branch ? [] : await commonList(tx, work), designsLater: branch ? fullDepthOf(tx.orgId) : input.fullDepth, ...(sources ? { sources } : {}), ...(branch ? { branch, decided } : {}) }
  const skill = await recoverySkill(tx, work.projectId, input.fullDepth)
  const rules = await rulesOfFeatures()
  return {
    skillId: skill.ownId,
    skillReads: readsOf(rules),
    ...prompts({
      writes: input.writes,
      questions: input.questions,
      repositories: kept ? { repositories: [name] } : { repositories: [], repositoriesOnDemand: [name] },
      rules: rules.map(ruleForPrompt),
      ...(await templateOfFeature()),
      lines: (continued) => areaPromptLines(p, skill.words, { continued }),
    }),
    // without the tools nothing it writes would be kept, so it does not read the area for nothing
    promptWithoutTools: AREA_WITHOUT_TOOLS,
    workingDirectory: REPOSITORY_MOUNT_ROOT,
    // the commit it read is reported for this repository, also when it is opened first
    repositories: [name],
    // a branch of the tree says what it writes; what it needs for that may be anywhere in the repository
    reads: { repository: name, places: branch ? ['/'] : area.paths.map((x) => x.path).slice(0, RECOVERY_LIMITS.filesPerAreaMax) },
  }
}
