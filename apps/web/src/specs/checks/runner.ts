/**
 * The checks of the open document (SPC-08 step 5), kept up to date while people type: when the page opens, and 400 ms after the last change
 * (anyone's), the document is serialized with SPC-15's serializer and its line map, sent with the spec's other
 * documents to the checks worker, and the findings are placed on their blocks (`placement.ts`), underlined
 * (`CheckDecorations.ts`) and listed (`store.ts`, the Checks tab).
 *
 * - The spec's other documents (a criterion no task covers is found across requirements and tasks) are read from the
 *   API: their text as stored, read again when their revision changes, checked at most every 30 s.
 * - When the worker throws, cannot start or takes longer than 5 s, the underlines go, the tab shows "Checks
 *   unavailable" with Retry, and the failure is reported with ids and the error's name only. Editing never waits.
 * - The server's checks (`specs.checks.get`, or `specs.document.checks` for a product or steering document) are read
 *   at most every 30 s for the one check the browser cannot run: ART-23's credential check (`SPEC_SECRET`).
 * - DSI-4: the terms agreed for the project (`terms/project-terms.ts`) go with each run, so the words it says not to use
 *   are marked with a hint; a list that arrives or changes after a run starts another one, and typing never waits for
 *   it. **Replace** proposes the agreed word in the place of the one found, as a suggestion (never a direct edit).
 * - USE-5: what the company map says of its words goes with them (`terms/map-words.ts`), while the map is on: a word that it says not to use, and a
 *   sentence that says something else of one than the map.
 * - LNG-3: a requirements document or a bug report that shows no language of its own is read in the project's, which is
 *   read once a page (`id-style.ts`) and goes with each run the same way.
 * - SCP-5: a quality target needs a proof: a test case or a named measurement. The criteria with an Active test case are
 *   read when a document of the spec has a target (`quality/tested.ts`), again after a test case changed, and go with
 *   each run; until they are known, nothing is said about any target.
 * - TRC-7: where the project wants a source for every requirement, the places that have one go with each run
 *   (`sources/coverage.ts`); a source that is added or taken away starts another one.
 * - SCP-10: the variants of the project go with each run, so a mark for a variant the project does not have, and a value a
 *   variant leaves empty, are found (`variants/project-variants.ts`); another list starts another run.
 * - #2547: a day or an amount that can be two is found while `specs.two_ways` is on; each of its `readings` can be suggested in its place. So is a
 *   place that says one of two things which its source can mean (`sources/means.ts`), until somebody says there which one is meant.
 * - SCP-11: the requirements that are "not now" go with each run (`scope/document-scope.ts`): nothing has to cover them.
 * - DSI-7: what a feature that uses AI has to say, and what its test sets came to: a document that says something about AI is
 *   checked with the project's test sets (`tests/ai/test-sets.ts`), and not before they are read.
 * - TST-1.3: the acceptance criteria the run's traceability finds in the open document are placed on their lines too,
 *   for their test counts (`tests/criterion-tests.ts`), in the same transaction as the underlines.
 */
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { type Transaction } from '@tiptap/pm/state'
import { createIdempotencyKey } from '@nexgile/platform-client'
import { N } from '@nexgile/spec-editor'
import type { SerializedLines } from '@nexgile/spec-editor/codec'
import type { SpecCheckDocumentKind, SpecCheckFile, SpecCheckFinding, SpecChecksOptions } from '@nexgile/spec-model/checks'
import { SPEC_PLACEHOLDER, hasPlaceholder } from '@nexgile/spec-model/placeholders'
import type { MapWord } from '@nexgile/spec-model/map-words'
import type { Term } from '@nexgile/spec-model/terms'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { flagsStore } from '../../shell/flags'
import { waitAfter } from '../editor/edit-mapping'
import { revealRange } from '../editor/reveal'
import { LONG_BLOCKS } from '../editor/when-idle'
import { isComment } from '../editor/nodes/RawBlockView'
import { checkDecorationsKey, checkDecorationsPlugin, checkRange, clearCheckMarks, setCheckMarks, type CheckMark } from './CheckDecorations'
import { knownStandard, loadStandard } from './id-style'
import { placeFindings, placeLines } from './placement'
import { serializedDoc } from './serialized'
import { clearCriterionAnchors, criterionTestsKey, setCriterionAnchors, type CriterionAnchor } from '../tests/criterion-tests'
import { collabAnchor } from '../suggestions/suggest-remote'
import { projectMapWords, projectTerms } from '../terms/project-terms'
import { qualityTargetsOn } from '../quality/open-state'
import { hasQualityTarget, testedCriteria } from '../quality/tested'
import { followTestSets, usesAi } from '../tests/ai/test-sets'
import { COUNT_CHANGING_VERBS } from '../tests/useCriterionTests'
import { followNotNow } from '../scope/document-scope'
import { followCoverage } from '../sources/coverage'
import { followSourceValues } from '../sources/means'
import { followProjectVariants } from '../variants/project-variants'
import { onProjectEvent } from '../versions/store'
import { createServerRead } from './server-read'
import { checksStore, choicesOf, type ShownFinding } from './store'
import { ChecksFailed, type ChecksClient } from './worker-client'

/** The wait after the last change before the checks run. */
export const CHECKS_DEBOUNCE_MS = 400
/** The spec's other documents and the server's checks are read at most this often. */
export const CHECKS_REFRESH_MS = 30_000

/**
 * The documents the checks read (a skill's front matter is among them: SSK-1). A feature and a system design document
 * are read for the project's terms (DSI-4) and for template placeholders, and the requirements on the page of a feature
 * as those of a spec (DPH-1); a knowledge note is not checked.
 */
export const CHECKED_KINDS: readonly SpecCheckDocumentKind[] = ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'skill', 'feature', 'system_design']
const SPEC_KINDS = new Set<string>(['requirements', 'bugfix', 'design', 'tasks'])

export type ChecksEditor = Pick<Editor, 'state' | 'view' | 'on' | 'off' | 'registerPlugin' | 'unregisterPlugin' | 'isDestroyed'>

export interface ChecksTarget {
  orgId: string
  /** The project, for its terms (DSI-4); without it no word is checked against them. */
  projectId?: string
  specId: string | null
  documentId: string
  kind: SpecCheckDocumentKind
  /** SGN-7: a person with a role on a part of the project: its terms, sources and tests, and the server's checks, are not theirs. */
  part?: boolean
}

export interface SpecChecksDeps {
  client: ChecksClient
  /** The API, for the spec's other documents and the server's checks; null in tests that need neither. */
  api: SpecsClient | null
  t: Translate
  report: (error: unknown) => void
  now?: () => number
  debounceMs?: number
  refreshMs?: number
  /** How long the stored text may follow the last change (`STORED_AFTER_MS`). */
  storedAfterMs?: number
  /** The anchor of a range for a suggestion (`collabAnchor` in the page; tests pass their own). */
  anchor?: typeof collabAnchor
  /** SCP-5: whether quality targets are on in the organisation. */
  qualityOn?: (orgId: string) => boolean
  /** DPH-1: whether the requirements on the page of a feature are checked (`specs.full_depth`). */
  depthOn?: (orgId: string) => boolean
  twoWaysOn?: (orgId: string) => boolean
  /** The project's event stream (the page's shared one). */
  onEvent?: (orgId: string, projectId: string, listener: (event: { verb: string }) => void) => () => void
}

/** A **Replace** whose word is no longer where the check found it: the next run reads the text again. */
export class TextChanged extends Error {
  readonly code = 'anchor_not_found'
  constructor() {
    super('The text changed since the check.')
    this.name = 'TextChanged'
  }
}

/** Whether a pending suggestion already takes text of the range away: its finding stays until somebody decides. */
export function hasPendingDeletion(doc: ProseMirrorNode, from: number, to: number): boolean {
  const type = doc.type.schema.marks[N.suggestionDelete]
  return Boolean(type) && doc.rangeHasMark(from, to, type!)
}

/** The words that the pending suggestions propose in place of the range: what each of them inserts in the same block. Two people can choose two. */
function proposedFor(doc: ProseMirrorNode, from: number, to: number): string {
  const taken = new Map<unknown, string>()
  doc.nodesBetween(from, to, (node) => {
    for (const mark of node.marks) if (mark.type.name === N.suggestionDelete) taken.set(mark.attrs.suggestionId, '')
  })
  doc.resolve(from).parent.descendants((node) => {
    if (!node.isText) return
    for (const mark of node.marks) {
      const words = mark.type.name === N.suggestionInsert ? taken.get(mark.attrs.suggestionId) : undefined
      if (words !== undefined) taken.set(mark.attrs.suggestionId, words + node.text)
    }
  })
  return [...new Set(taken.values())].filter(Boolean).join(' / ')
}

/** The text of a block as it stands, without what is only suggested; `prose`: also without what stands in backticks. */
function wordsOf(block: ProseMirrorNode, prose = false): string {
  let words = ''
  block.descendants((node) => {
    if (node.isText && !node.marks.some((mark) => mark.type.name === N.suggestionInsert || (prose && mark.type.spec.code))) words += node.text
  })
  return words
}

/** Whether there is any text but headings, comments, suggestions, and the sentences of a template that still have a blank (`<trigger>`). */
export function isWritten(doc: ProseMirrorNode): boolean {
  let has = false
  doc.descendants((node) => {
    if (has || node.type.name === N.heading || node.type.name === N.frontMatter) return false
    const text = node.isTextblock || node.type.name === N.rawBlock ? wordsOf(node).trim() : ''
    has = text !== '' && !(node.type.name === N.rawBlock && isComment(text)) && !hasPlaceholder(wordsOf(node, true))
    return !has
  })
  return has
}

/** The underlines without those that go over a blank of the template (`<trigger>`): the sentence is not finished, and the blank has its own. */
function withoutUnwritten(marks: readonly CheckMark[]): CheckMark[] {
  const blanks = marks.filter((mark) => mark.code === SPEC_PLACEHOLDER)
  return marks.filter((mark) => mark.code === SPEC_PLACEHOLDER || !blanks.some((blank) => mark.from <= blank.from && blank.to <= mark.to))
}

/** The words of a finding: its own key when the checks word it, else the linter's sentence. */
export function findingText(finding: SpecCheckFinding, t: Translate): string {
  return finding.messageKey ? t(finding.messageKey, finding.values) : finding.message
}

function shown(findings: readonly SpecCheckFinding[], t: Translate, prefix: string, underlined: (index: number) => boolean): ShownFinding[] {
  return findings.map((finding, index) => ({ ...finding, id: `${prefix}${index}`, text: findingText(finding, t), underlined: underlined(index) }))
}

/** Starts the checks of `target` in `editor`; the function returned stops them and takes the underlines away. */
export function startSpecChecks(editor: ChecksEditor, target: ChecksTarget, deps: SpecChecksDeps): () => void {
  const { client, api, t } = deps
  const now = deps.now ?? (() => Date.now())
  const debounceMs = deps.debounceMs ?? CHECKS_DEBOUNCE_MS
  const refreshMs = deps.refreshMs ?? CHECKS_REFRESH_MS
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let round = 0
  const others = new Map<string, { revision: number; markdown: string; kind: SpecCheckDocumentKind }>()
  let options: Omit<SpecChecksOptions, 'secrets' | 'compareMeanings'> = {}
  let othersAt = Number.NEGATIVE_INFINITY
  let othersLoading: Promise<void> | null = null
  let terms: { list: readonly Term[]; key: string } = { list: [], key: '[]' }
  let mapWords: { from: unknown; list: readonly MapWord[]; key: string } = { from: null, list: [], key: '[]' }
  /** SCP-5: the criteria with an Active test case; undefined until they are read. */
  let tested: readonly string[] | undefined
  let testedAt = Number.NEGATIVE_INFINITY
  let testedLoading = false
  const qualityOn = deps.qualityOn ?? qualityTargetsOn
  const twoWaysOn = deps.twoWaysOn ?? ((orgId) => flagsStore.isOn(orgId, 'specs.two_ways'))
  const depthOn = deps.depthOn ?? ((orgId) => flagsStore.isSetOn(orgId, 'specs.full_depth'))

  // the page's editors have the plugin from the start (`specPageExtensions`); another editor gets it here
  const ownPlugin = !checkDecorationsKey.getState(editor.state)
  if (ownPlugin) editor.registerPlugin(checkDecorationsPlugin())
  checksStore.update(target.documentId, { kind: target.kind })

  const dispatch = (make: (tr: Transaction) => Transaction) => {
    if (stopped || editor.isDestroyed) return
    editor.view.dispatch(make(editor.state.tr))
  }

  const loadOthers = (): Promise<void> => {
    if (!api || !target.specId || othersLoading || now() - othersAt < refreshMs) return othersLoading ?? Promise.resolve()
    othersAt = now()
    const specId = target.specId
    othersLoading = (async () => {
      try {
        const spec = await api.call('specs.specs.get', { params: { orgId: target.orgId, specId } })
        options = { name: spec.slug, type: spec.type }
        const wanted = spec.documents.filter((d) => SPEC_KINDS.has(d.kind) && d.id !== target.documentId)
        for (const id of [...others.keys()]) if (!wanted.some((d) => d.id === id)) others.delete(id)
        await Promise.all(
          wanted
            .filter((d) => others.get(d.id)?.revision !== d.revision)
            .map(async (d) => {
              const document = await api.call('specs.document.get', { params: { orgId: target.orgId, documentId: d.id } })
              others.set(d.id, { revision: document.revision, markdown: document.markdown, kind: d.kind as SpecCheckDocumentKind })
            }),
        )
      } catch {
        // the open document is still checked; the others are read again in half the usual time
        othersAt = now() - refreshMs / 2
      } finally {
        othersLoading = null
      }
    })()
    return othersLoading
  }

  // the run goes on with the list it has; another list starts another run
  const loadTerms = () => {
    if (!api || !target.projectId || target.part || target.kind === 'skill') return
    void projectTerms(api, target.orgId, target.projectId, { now, refreshMs }).then((list) => {
      if (stopped || list === terms.list) return
      const key = JSON.stringify(list)
      const changed = key !== terms.key
      terms = { list, key }
      if (changed) schedule()
    })
    void projectMapWords(api, target.orgId, target.projectId, { now, refreshMs }).then((list) => {
      if (stopped || list === mapWords.from) return
      const words = list.items.map(({ entry, title, also, avoid, meaning }) => ({ entry, title, also, avoid, meaning }))
      const key = JSON.stringify(words)
      const changed = key !== mapWords.key
      mapWords = { from: list, list: words, key }
      if (changed) schedule()
    })
  }

  let language = target.projectId ? knownStandard(target.projectId)?.language : undefined
  let languageAsked = false
  const loadLanguage = () => {
    // a page of another kind has no criteria to read, but days and amounts that its language settles
    if (!api || !target.projectId || target.kind === 'skill' || !(SPEC_KINDS.has(target.kind) || twoWaysOn(target.orgId))) return
    const known = knownStandard(target.projectId)
    if (known) language = known.language
    else if (!languageAsked) {
      languageAsked = true
      void loadStandard(target.orgId, target.projectId, api).then((standard) => {
        if (stopped || standard.language === (language ?? 'en')) return
        language = standard.language
        schedule()
      })
    }
  }

  // the run goes on with what is known; another answer starts another run
  const loadTested = () => {
    if (!api || !target.projectId || target.part || !target.specId || testedLoading || now() - testedAt < refreshMs) return
    testedAt = now()
    testedLoading = true
    const asked = testedAt
    void testedCriteria(api, { orgId: target.orgId, projectId: target.projectId, specId: target.specId }).then((list) => {
      testedLoading = false
      if (stopped) return
      // a test case changed while this was read: read it again
      if (testedAt !== asked) schedule()
      if (list === null || (tested && JSON.stringify(list) === JSON.stringify(tested))) return
      tested = list
      schedule()
    })
  }
  /** What goes with a run about the proof of quality targets. */
  const proofOf = (files: readonly SpecCheckFile[]): Pick<SpecChecksOptions, 'tested'> => {
    if (!qualityOn(target.orgId) || !files.some((f) => (f.kind === 'requirements' || f.kind === 'product') && hasQualityTarget(f.markdown))) return {}
    // a product document's rules have no test cases: a named measurement is their proof
    if (!target.specId) return { tested: [] }
    loadTested()
    return tested ? { tested } : {}
  }

  const loadServer = async () => {
    if (!api || target.part) return
    checksStore.update(target.documentId, { server: { ...checksStore.get(target.documentId).server, status: checksStore.get(target.documentId).server.status === 'ready' ? 'ready' : 'loading' } })
    const call = target.specId
      ? api.call('specs.checks.get', { params: { orgId: target.orgId, specId: target.specId } })
      : api.call('specs.document.checks', { params: { orgId: target.orgId, documentId: target.documentId } })
    await call.then(
      (result) => {
        if (stopped) return
        const secrets = result.findings.filter((f) => f.source === 'secret')
        checksStore.update(target.documentId, { server: { status: 'ready', findings: shown(secrets, t, 'server-', () => false) } })
      },
      () => {
        if (stopped) return
        checksStore.update(target.documentId, { server: { status: 'unavailable', findings: checksStore.get(target.documentId).server.findings } })
      },
    )
  }
  const server = createServerRead({ read: loadServer, refreshMs, storedAfterMs: deps.storedAfterMs, now })

  // TST-1.3: the criteria's places, for their test counts, on an editor that shows them
  const withCriteria = (tr: Transaction, anchors: readonly CriterionAnchor[] | null, doc: ProseMirrorNode | null): Transaction => {
    if (!criterionTestsKey.getState(editor.state)) return tr
    return anchors && doc ? setCriterionAnchors(tr, anchors, doc) : clearCriterionAnchors(tr)
  }

  const unavailable = (error: unknown) => {
    dispatch((tr) => withCriteria(clearCheckMarks(tr), null, null))
    checksStore.update(target.documentId, { status: 'unavailable', failure: error instanceof ChecksFailed ? error.reason : 'threw', findings: [], omitted: 0, traceability: null })
    deps.report(error)
  }

  const run = async () => {
    timer = null
    if (stopped || editor.isDestroyed) return
    const mine = ++round
    loadTerms()
    loadLanguage()
    await loadOthers()
    if (stopped || mine !== round || editor.isDestroyed) return
    const doc: ProseMirrorNode = editor.state.doc
    let serialized: SerializedLines
    try {
      serialized = serializedDoc(doc)
    } catch (error) {
      unavailable(error)
      return
    }
    const files: SpecCheckFile[] = [{ kind: target.kind, markdown: serialized.markdown }]
    for (const other of others.values()) if (other.kind !== target.kind) files.push({ kind: other.kind, markdown: other.markdown })
    if (checksStore.get(target.documentId).status !== 'ready') checksStore.update(target.documentId, { status: 'running' })
    const started = now()
    const sourced = coverage?.sourced()
    const twoWays = twoWaysOn(target.orgId)
    const sourceValues = twoWays ? (ofSources?.values() ?? []).map((one) => ({ ...one, file: target.kind })) : []
    const notNow = scope?.notNow().ids
    const variants = differs?.variants() ?? []
    const aiTestSets = testSets && files.some((f) => f.kind === 'requirements' && usesAi(f.markdown)) ? testSets.facts() : null
    let result
    try {
      result = await client.run(files, { ...options, ...(twoWays ? { twoWays } : {}), ...(sourceValues.length > 0 ? { sourceValues } : {}), ...(target.kind === 'feature' && depthOn(target.orgId) ? { featureRequirements: true } : {}), ...(sourced ? { sourced } : {}), ...(notNow?.size ? { notNow: [...notNow] } : {}), ...(language ? { language } : {}), ...(variants.length > 0 ? { variants } : {}), ...(aiTestSets ? { aiTestSets } : {}), ...(terms.list.length > 0 ? { terms: terms.list } : {}), ...(mapWords.list.length > 0 ? { mapWords: mapWords.list } : {}), ...proofOf(files) })
    } catch (error) {
      if (!stopped && mine === round) unavailable(error)
      return
    }
    if (!result || stopped || mine !== round) return
    const own = result.findings.filter((f) => f.file === target.kind)
    const rest = result.findings.filter((f) => f.file !== target.kind)
    const placed = placeFindings(own, { doc, ...serialized })
    const ownShown = shown(placed, t, 'f-', (i) => placed[i]!.from !== null && placed[i]!.to !== null && placed[i]!.from! < placed[i]!.to!).map((f, i) =>
      choicesOf(f).length > 0 && f.underlined && hasPendingDeletion(doc, placed[i]!.from!, placed[i]!.to!) ? { ...f, suggested: true, ...(f.readings ? { proposed: proposedFor(doc, placed[i]!.from!, placed[i]!.to!) } : {}) } : f,
    )
    const all: CheckMark[] = ownShown.flatMap((f, i) => (f.underlined ? [{ id: f.id, from: placed[i]!.from!, to: placed[i]!.to!, severity: f.severity, code: f.code, text: f.text }] : []))
    // What nobody has written yet is no mistake of anybody: nothing is underlined in a document of headings alone, and in a sentence of the
    // template only its blanks. The list has it all.
    const marks = isWritten(doc) ? withoutUnwritten(all) : []
    const criteria = (result.traceability?.criteria ?? []).filter((c) => c.file === target.kind)
    const places = placeLines(criteria.map((c) => c.line), { doc, ...serialized })
    const anchors: CriterionAnchor[] = criteria.flatMap((c, i) => (places[i] ? [{ id: c.id, pos: places[i]!.to }] : []))
    dispatch((tr) => withCriteria(setCheckMarks(tr, marks, doc), anchors, doc))
    checksStore.update(target.documentId, {
      status: 'ready',
      failure: null,
      findings: [...ownShown, ...shown(rest, t, 'o-', () => false)],
      omitted: result.omitted,
      traceability: result.traceability ?? null,
      language: result.languages?.find((l) => l.file === target.kind) ?? null,
      durationMs: Math.round(now() - started),
    })
    server.ran(serialized.markdown)
  }

  const coverage = api ? followCoverage(api, target, () => schedule()) : null
  const ofSources = api ? followSourceValues(api, target, () => schedule(0)) : null
  const scope = api && SPEC_KINDS.has(target.kind) ? followNotNow(api, target, () => schedule()) : null

  const differs = api ? followProjectVariants(api, target, () => schedule()) : null
  const testSets = api && SPEC_KINDS.has(target.kind) ? followTestSets(api, target, () => schedule()) : null

  const schedule = (ms = debounceMs) => {
    if (stopped) return
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => void run(), ms)
  }

  const reveal = (id: string) => {
    if (stopped || editor.isDestroyed) return
    const state = editor.state
    let range = checkRange(state, id)
    if (!range) {
      // a finding without an underline (the server's, or a line no block holds): its line in the document as it is now
      const finding = [...checksStore.get(target.documentId).findings, ...checksStore.get(target.documentId).server.findings].find((f) => f.id === id)
      if (!finding || finding.file !== target.kind) return
      const placed = placeFindings([finding], { doc: state.doc, ...serializedDoc(state.doc) })[0]
      if (!placed || placed.from === null || placed.to === null) return
      range = { from: placed.from, to: placed.to }
    }
    revealRange(editor, range)
  }

  // one request per finding however often it is pressed; the same press again after a failure keeps its key
  const replacing = new Map<string, { key: string; running: Promise<void> | null }>()
  const replace = (id: string, chosen?: string): Promise<void> => {
    const finding = checksStore.get(target.documentId).findings.find((f) => f.id === id)
    const text = chosen ?? finding?.replacement
    if (!api || stopped || editor.isDestroyed || !finding || text === undefined || !choicesOf(finding).includes(text)) return Promise.reject(new TextChanged())
    const state = editor.state
    const range = checkRange(state, id)
    const found = finding.values?.found
    // the underline moves with every edit: what it covers now has to be the word that was found
    if (!range || state.doc.textBetween(range.from, range.to) !== found) return Promise.reject(new TextChanged())
    if (hasPendingDeletion(state.doc, range.from, range.to)) return Promise.resolve()
    const press = `${range.from}:${found}:${text}`
    const known = replacing.get(press)
    if (known?.running) return known.running
    const entry: { key: string; running: Promise<void> | null } = { key: known?.key ?? createIdempotencyKey(), running: null }
    replacing.set(press, entry)
    entry.running = (async () => {
      try {
        const anchor = (deps.anchor ?? collabAnchor)(target.kind, state, range.from, range.to)
        await api.call('specs.suggestions.create', { params: { orgId: target.orgId, documentId: target.documentId }, body: { kind: 'replace', anchor, text } }, { idempotencyKey: entry.key })
        replacing.delete(press)
        // shown as proposed at once; the next run reads the suggestion's marks
        checksStore.update(target.documentId, { findings: checksStore.get(target.documentId).findings.map((f) => (f.id === id && f.line === finding.line && f.column === finding.column ? { ...f, suggested: true, ...(f.readings ? { proposed: text } : {}) } : f)) })
      } finally {
        entry.running = null
      }
    })()
    return entry.running
  }

  const detach = checksStore.attach(target.documentId, {
    retry: () => {
      client.restart()
      othersAt = Number.NEGATIVE_INFINITY
      server.forget()
      checksStore.update(target.documentId, { status: 'running', failure: null })
      if (timer !== null) clearTimeout(timer)
      void run()
    },
    reveal,
    replace,
  })

  const stopEvents = target.projectId && target.specId
    ? (deps.onEvent ?? onProjectEvent)(target.orgId, target.projectId, (event) => {
        if (!COUNT_CHANGING_VERBS.has(event.verb) || (tested === undefined && !testedLoading)) return
        testedAt = Number.NEGATIVE_INFINITY
        schedule()
      })
    : null
  const onUpdate = (event?: { transaction?: Transaction }) => schedule(waitAfter(event, debounceMs))
  editor.on('update', onUpdate)
  // a text that is there already is read at once, like one that comes (`waitAfter`): the number of what was found stands with the rest of the
  // page. A very long one is drawn first.
  const { content, childCount } = editor.state.doc
  schedule(content.size > 2 && childCount <= LONG_BLOCKS ? 0 : debounceMs)

  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
    server.stop()
    editor.off('update', onUpdate)
    stopEvents?.()
    coverage?.stop()
    ofSources?.stop()
    scope?.stop()
    differs?.stop()
    testSets?.stop()
    detach()
    if (editor.isDestroyed || !checkDecorationsKey.getState(editor.state)) return
    if (ownPlugin) editor.unregisterPlugin(checkDecorationsKey)
    else editor.view.dispatch(clearCheckMarks(editor.state.tr))
  }
}
