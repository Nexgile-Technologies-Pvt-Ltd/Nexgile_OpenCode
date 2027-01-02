/**
 * Artifact tool callbacks (ART-13, #246): the server side of create_artifact,
 * update_artifact, read_artifact, list_artifacts, delete_artifact,
 * write_artifact_data, and read_rows / write_rows (ART-46). SessionManager binds one set per session; both backends
 * (Claude Agent SDK and Pi) reach them through the same session-tools-core
 * handlers.
 *
 * Provenance is read from the session at each call (`facts()`), never from
 * tool input. Deleting asks the person and is refused where no one can answer.
 */

import { checkDashboard, compileDataArtifact, dashboardCheckText } from '@nexgile/shared/artifacts/data'
import { existsSync } from '@nexgile/shared/utils/guarded-fs'
import { realpath, stat } from '@nexgile/shared/utils/guarded-fs-promises'
import { isFileClosedToTools, readProjectFile } from '@nexgile/shared/agent/project-files'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import {
  ARTIFACT_LIMITS,
  type ArtifactConfig,
  type ArtifactToolRef,
  type ArtifactType,
  type ArtifactVersionCheck,
} from '@nexgile/core/types'
import type {
  ArtifactDataToolPatch,
  ArtifactRowToolOp,
  ArtifactsToolCallbacks,
  ArtifactToolSummary,
  ArtifactToolType,
  CreateArtifactToolInput,
  ExportArtifactToolInput,
  UpdateArtifactToolInput,
} from '@nexgile/session-tools-core'
import type { ArtifactsPolicyState } from '@nexgile/shared/artifacts/policy'
import { ArtifactStaleError, applyTextEdits, artifactPaths, readArtifactPageContent, recordArtifactCheckLeft, setArtifactVersionReference } from '@nexgile/shared/artifacts/store'
import { checkPassOf, foldedVersionNote, stickyFindings, type ArtifactCheckPass } from '@nexgile/shared/artifacts/fix-passes'
import { validateArtifactContent } from '@nexgile/shared/artifacts/content-checks'
import { isPageType } from '@nexgile/shared/artifacts/page-types'
import { appBuildErrorText, buildAppArtifact } from './app-build'
import { artifactQuickstart, leftTemplateText, type ArtifactQuickstartRequest } from '@nexgile/shared/artifacts/guides'
import { RECENT_DESIGN_ARTIFACTS, STYLE_NAMING_TYPES, designStyleOfContent, recentDesignStylesNote } from '@nexgile/shared/artifacts/design-variety'
import { assertNoSecretInData } from '@nexgile/shared/artifacts/secret-check'
import { isProjectStatusBoard } from '../threads/status-board-id'
import { artifactChangeRefusal, artifactRowsRefusal, credentialFormRefusal, untrustedReadReason, wrapUntrustedArtifactContent, wrapUntrustedArtifactRows } from '@nexgile/shared/artifacts/trust'
import type { ArtifactRowWrite } from '@nexgile/shared/artifacts/rows'
import { applySheetToolEdits, describeFormulaResults, describeSheetForAgent, isSheetCellPath, parseSheetContent } from '@nexgile/shared/artifact-types/sheet'
import { applyDesignToolEdits, isDesignFramePath, parseDesignContent } from '@nexgile/shared/artifact-types/design'
import { checkSelectionGuard, selectionGuardRefusal } from '@nexgile/shared/artifacts/selection'
import { applyWhiteboardToolEdits, describeWhiteboardForAgent, isWhiteboardPath, parseWhiteboardContent } from '@nexgile/shared/artifact-types/whiteboard'
import type { ArtifactSessionFacts } from './provenance'
import { moveSelectionGuard, selectionGuardFor } from './selection-guards'
import { commentReference } from '@nexgile/shared/artifacts/comments'
import { contractCheckText, contractRefusalText, isBlockingFinding, lintAppContract, lintPageContract, missingScriptsFinding, templateTextFinding } from './contract-lint'
import { getArtifactService, type ArtifactService, type ArtifactWorkspace } from './service'
import { exportArtifact } from './export'
import { RENDER_CHECKED_TYPES, runVersionRenderCheck, sheetFormulaFinding, type ArtifactRenderChecker } from './render-check'
import type { RenderFinding } from '@nexgile/shared/artifacts/render-check'
import { applyCanvasEdits, CANVAS_THEMES, CanvasEditError, checkDeck, compileCanvasSpec, deckCheckText, designCheckText, measureDesignCanvas } from '@nexgile/ui/canvas/deck-tools'
import { dashboardBrandNote, deckThemeNote, designSystemGuide, lookUpArtifactDesignSystem, offSystemRenderFinding, withDesignSystemDashboardBrand, withDesignSystemDeckTheme } from './design-system'
import type { DesignSystemLookup } from '@nexgile/shared/design-system'

/** ART-47: an update of a project's status board page, refused. */
const STATUS_BOARD_PAGE_REFUSAL = (name: string) =>
  `"${name}" is the project's status board: its page stays as the app made it, and only its rows change. Write a thread's row with write_rows (collection "threads", the thread's id) instead. Nothing was written.`

/** ART-47: a write of a status board's rows by anyone but the project's coordinator, refused. */
function statusBoardRowsRefusal(name: string, fromThread: boolean): string {
  return fromThread
    ? `Only the project's coordinator writes the rows of "${name}", the project's status board; the app keeps your row's state as you work. To change what your row says, tell the coordinator with message_project or in your report. Nothing was written.`
    : `Only the project's coordinator writes the rows of "${name}", the project's status board. Nothing was written.`
}

export interface ArtifactToolDeps {
  workspace: ArtifactWorkspace
  /** What the server knows about the calling session, read at each call. */
  facts: () => ArtifactSessionFacts
  /** The session's working folder (a relative `src` resolves against it). */
  workingDirectory: () => string | undefined
  /** Whether a person watches the session and can answer a question (not a scheduled run or automation). */
  isAttended: () => boolean
  /** Asks the person to confirm; resolves true only on an explicit yes. */
  confirm: (question: string, yes: string, no: string) => Promise<boolean>
  /** The type's guide (create_artifact with only a type). */
  quickstart?: (type: ArtifactType, request?: ArtifactQuickstartRequest) => Promise<string>
  /** Where the bundled docs are (the templates the page check compares with). Default: the app's resources. */
  docsDir?: string
  /**
   * ART-32: the design system in force for this chat's folder, looked up at each call. Default:
   * the lookup on `workingDirectory()` (nothing without a folder).
   */
  designSystem?: () => DesignSystemLookup | undefined
  /** A content check run before anything is written (mermaid parses, svg has one root…). */
  checkContent?: (type: ArtifactType, content: string) => Promise<{ ok: true } | { ok: false; message: string }>
  /**
   * Policy hook (ART-35 allowed types, ART-37 artifacts off): a refusal naming the setting, or null.
   * Asked before every create and update; until those settings land nothing is refused here.
   */
  policy?: (type: ArtifactType) => string | null | Promise<string | null>
  /** ART-24: the title of the session or thread that owns an artifact, for a refusal that names it. */
  ownerLabel?: (owner: ArtifactConfig['owner']) => string | undefined
  /**
   * ART-40: what this session was sent so far (its messages' text): a comment whose reference is
   * in it was given to it, and the next version it writes answers it.
   */
  conversationText?: () => string
  /**
   * ART-62: the person's latest request to this session (their last message): the dashboard check
   * names a figure it gives that the dashboard leaves out.
   */
  requestText?: () => string
  /** After write_artifact_data wrote a page's data (ART-10): poke the watcher so pages:changed goes out. */
  onPageDataWritten?: (slug: string) => void
  /**
   * ART-36: the organisation's artifact policy, read at each export (formats allowed, exports on).
   * Without it export_artifact is not offered.
   */
  exportPolicy?: () => ArtifactsPolicyState
  /** ART-36: the session's title, recorded on a Library copy. */
  sessionName?: () => string | undefined
  /**
   * ART-20: the render check after each create and update of a visual artifact. Without it no check
   * runs and the result says nothing of one (tests, hosts with no artifacts viewer).
   */
  renderCheck?: {
    /** The setting and the organisation's switch (`policy.renderCheck`), read at each write. */
    enabled: () => boolean
    /** The session's model sees images: it gets the pictures. Absent or undefined: it does. */
    seesImages?: () => boolean | undefined
    /** For tests; else the host's (`setArtifactRenderChecker`). */
    checker?: ArtifactRenderChecker | null
  }
  service?: ArtifactService
}

/**
 * Types whose content is a page with forms (ART-24's credential form check). An app's TSX holds
 * its forms as JSX, which the check reads the same way (its built page is checked by ART-67).
 */
const PAGE_TYPES: ReadonlySet<ArtifactType> = new Set(['html', 'design', 'app'])

function summary(config: ArtifactConfig): ArtifactToolSummary {
  return {
    id: config.id,
    type: config.type,
    name: config.name,
    description: config.description,
    icon: config.icon,
    currentVersion: config.currentVersion,
    updatedAt: config.updatedAt,
    place: config.provenance.place,
    ...(config.provenance.projectId ? { projectId: config.provenance.projectId } : {}),
    ...(config.provenance.threadId ? { threadId: config.provenance.threadId } : {}),
    ...(config.pinned ? { pinned: true } : {}),
  }
}

/**
 * Types with a page data store (`write_artifact_data`). Not `app`: an app keeps its data in rows
 * (`write_rows`, ART-70), so it gets no second store.
 */
const DATA_TYPES: ReadonlySet<string> = new Set(['html', 'data'])

/**
 * The guide `create_artifact { type }` returns: the ART-15 artifacts guide for that type, or a
 * short note when the app's bundled docs cannot be read, so the tool always answers.
 */
export async function defaultArtifactQuickstart(type: ArtifactType, docsDir?: string, request: ArtifactQuickstartRequest = {}): Promise<string> {
  // A template or a style asked for by name: an unknown one is the agent's mistake to hear about.
  if (request.template !== undefined || request.style !== undefined) {
    return artifactQuickstart(type, { ...(docsDir ? { docsDir } : {}), ...request })
  }
  try {
    return artifactQuickstart(type, docsDir ? { docsDir } : {})
  } catch (error) {
    // Said out loud: a silent fallback hid a guide that never loaded (CRLF docs on Windows)
    console.error(`[artifacts] The ${type} guide could not be read, so create_artifact answered with the short note:`, error instanceof Error ? error.message : error)
    return [
      `GUIDE FOR A ${type.toUpperCase()} ARTIFACT (type "${type}")`,
      `Nothing is made yet. Call create_artifact again with type "${type}", a name of 2 to 4 words, a one-sentence description, a one-word icon and the content (or src, a file you wrote).`,
      `At most ${ARTIFACT_LIMITS.maxVersionBytes / (1024 * 1024)} MB per version. Change it later with update_artifact (base plus edits).`,
      `The app could not load the full ${type} guide (${error instanceof Error ? error.message : String(error)}). Read ~/.nexgile-opencode/docs/artifact-types/${type}.md and ~/.nexgile-opencode/docs/artifacts.md before you write it, and tell the person the guide did not load.`,
    ].join('\n')
  }
}

/** The ART-18 content check (mermaid parses, svg has one well-formed root; other types pass). */
export async function defaultArtifactContentCheck(type: ArtifactType, content: string): Promise<{ ok: true } | { ok: false; message: string }> {
  // Nothing to show: the person would open a blank artifact
  if (!content.trim()) return { ok: false, message: `The ${type} artifact is empty: write its content.` }
  if (type === 'slides') return checkSlidesContent(content)
  return validateArtifactContent(type, content)
}

/**
 * A `slides` version must be deck JSON the viewer can draw (the guide's format). Before this a
 * deck that did not compile (not JSON, no slides) was stored, and the person opened "This canvas
 * could not be drawn".
 */
export function checkSlidesContent(content: string): { ok: true } | { ok: false; message: string } {
  let spec: unknown
  try {
    spec = JSON.parse(content)
  } catch (error) {
    return { ok: false, message: `The deck is not deck JSON (${error instanceof Error ? error.message : String(error)}). Write it in the format of ~/.nexgile-opencode/docs/artifact-types/slides.md.` }
  }
  try {
    compileCanvasSpec(spec, 'slides')
  } catch (error) {
    return { ok: false, message: `The deck does not compile: ${error instanceof Error ? error.message : String(error)}. See ~/.nexgile-opencode/docs/artifact-types/slides.md.` }
  }
  return { ok: true }
}

/** `path` with its links followed. Of a file that is not there, those of the folders above it: it is still inside them when they are reached by a link. */
async function realPathOf(path: string): Promise<string> {
  const whole = resolve(path)
  for (let there = whole; ; there = dirname(there)) {
    const real = await realpath(there).catch(() => null)
    if (real !== null) return join(real, relative(there, whole))
    if (dirname(there) === there) return whole
  }
}

function isInside(path: string, folder: string): boolean {
  const rel = relative(folder, path)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * Reads `src` (a file the agent wrote) as version content, refusing a file over the limit before
 * reading it. Only a file inside the session's working folder or its workspace (where its session
 * folder is) is read, its links followed first, so `src` never copies a file from elsewhere on
 * the computer (~/.ssh, another project) into an artifact that a write tool can then share.
 */
export async function readSource(src: string, workingDirectory: string | undefined, workspaceRoot: string): Promise<string> {
  const start = workingDirectory ?? workspaceRoot
  const path = isAbsolute(src) ? src : resolve(start, src)
  const real = await realPathOf(path)
  const roots = [workingDirectory, workspaceRoot].filter((folder): folder is string => !!folder)
  const realRoots = await Promise.all(roots.map(realPathOf))
  if (!realRoots.some(folder => isInside(real, folder))) {
    throw new Error(`src "${src}" is outside this session's folders (${roots.join(', ')}). Give a file inside them, or the content itself.`)
  }
  const info = await stat(real).catch(() => null)
  if (!info?.isFile()) throw new Error(`src "${src}" is not a file.${isAbsolute(src) ? '' : ` A relative src starts in ${start}: give the file's whole path if it is elsewhere.`}`)
  if (info.size > ARTIFACT_LIMITS.maxVersionBytes) {
    throw new Error(`src "${src}" is ${info.size} bytes; the limit is 5 MB (${ARTIFACT_LIMITS.maxVersionBytes} bytes) per version.`)
  }
  // Where the open file is, and not what the name leads to by now: a command of the chat can put a link there in between
  const bytes = await readProjectFile(real, place => isFileClosedToTools(place) || !realRoots.some(folder => isInside(place, folder)))
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = '\u0000'
  }
  if (text.includes('\u0000')) {
    throw new Error(`src "${src}" is not a text file (UTF-8). Give a text file, or the content itself.`)
  }
  return text
}

type StructuredEditResult = { ok: true; content: string } | { ok: false; error: string; unreadable?: boolean }

/** Cell edits on a sheet's content (ART-43). */
function sheetEdits(content: string, edits: readonly { old: string; new: string }[]): StructuredEditResult {
  const parsed = parseSheetContent(content)
  if (!parsed.ok) return { ok: false, error: parsed.error, unreadable: true }
  const applied = applySheetToolEdits(parsed.content, edits)
  if (!applied?.ok) return { ok: false, error: applied ? applied.error : 'no cell edits' }
  return { ok: true, content: JSON.stringify(applied.content, null, 2) }
}

/** Frame edits on a design's content (ART-42). */
function designEdits(content: string, edits: readonly { old: string; new: string }[]): StructuredEditResult {
  const parsed = parseDesignContent(content)
  if (!parsed.ok) return { ok: false, error: parsed.error, unreadable: true }
  const applied = applyDesignToolEdits(parsed.spec, edits)
  if (!applied?.ok) return { ok: false, error: applied ? applied.error : 'no frame edits' }
  return { ok: true, content: JSON.stringify(applied.spec, null, 2) }
}

/** Edits on a deck's content (ART-33): those with `slide` are matched inside that slide alone. */
function slideEdits(content: string, edits: readonly { old: string; new: string; slide?: string }[]): StructuredEditResult {
  try {
    JSON.parse(content)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'not JSON', unreadable: true }
  }
  try {
    return { ok: true, content: applyCanvasEdits(content, edits) }
  } catch (error) {
    if (error instanceof CanvasEditError) return { ok: false, error: error.message }
    throw error
  }
}

/**
 * The deck check (ART-33) of a `slides` version: the deck rules' findings as the result's `check`,
 * or null for a deck that is not canvas JSON (a Markdown deck) or does not compile.
 */
export function deckCheck(type: string, version: number, content: string, pass: ArtifactCheckPass = 'first'): string | null {
  if (type !== 'slides') return null
  try {
    const spec = JSON.parse(content)
    return deckCheckText(version, checkDeck(spec, compileCanvasSpec(spec, 'slides')), { pass })
  } catch {
    return null
  }
}

/**
 * The design check (ART-42) of a `design` version: the design rules' findings (safe area, text
 * size, contrast, fonts, alt text) as the result's `check`, the same rules the viewer lists under
 * the canvas, or null for content that does not compile. A design with no theme of its own is
 * drawn on the app's light or dark canvas, so it is measured on both and each finding named once.
 * On the one fix pass (`fixPass`) the findings are only reported.
 */
export function designCheck(type: string, version: number, content: string, pass: ArtifactCheckPass | boolean = 'first'): string | null {
  if (type !== 'design') return null
  try {
    const spec = JSON.parse(content)
    const light = compileCanvasSpec(spec, 'design', undefined, { defaultTheme: CANVAS_THEMES.light! })
    return designCheckText(version, light, designRuleFindings(spec), { pass: typeof pass === 'boolean' ? (pass ? 'last' : 'first') : pass })
  } catch {
    return null
  }
}

/** A design's rule findings, measured on the app's light and dark canvas, each line once (ART-42). */
function designRuleFindings(spec: unknown) {
  const light = compileCanvasSpec(spec, 'design', undefined, { defaultTheme: CANVAS_THEMES.light! })
  const dark = compileCanvasSpec(spec, 'design', undefined, { defaultTheme: CANVAS_THEMES.dark! })
  const seen = new Set<string>()
  return [...measureDesignCanvas(light), ...measureDesignCanvas(dark)].filter((finding) => !seen.has(finding.text) && !!seen.add(finding.text))
}

/**
 * The deck and design rules' findings of a version as kinds and lines, for what the passes left
 * (`fix-passes.ts`): a deck's contrast, a design's contrast and cut-off text. None for other types.
 */
export function ruleFindings(type: string, content: string): Array<{ kind: string; text: string }> {
  if (type !== 'slides' && type !== 'design') return []
  try {
    const spec = JSON.parse(content)
    if (type === 'design') return designRuleFindings(spec).map((finding) => ({ kind: finding.kind, text: finding.text }))
    return checkDeck(spec, compileCanvasSpec(spec, 'slides')).findings.map((finding) => ({
      kind: finding.rule,
      text: `${finding.slideId ? `${finding.slideId}: ` : ''}${finding.message}`,
    }))
  } catch {
    return []
  }
}

/** Node and edge edits on a whiteboard's content, by id (ART-50). */
function whiteboardEdits(content: string, edits: readonly { old: string; new: string }[]): StructuredEditResult {
  const parsed = parseWhiteboardContent(content)
  if (!parsed.ok) return { ok: false, error: parsed.error, unreadable: true }
  const applied = applyWhiteboardToolEdits(parsed.content, edits)
  if (!applied?.ok) return { ok: false, error: applied ? applied.error : 'no board edits' }
  return { ok: true, content: JSON.stringify(applied.content, null, 2) }
}

/**
 * A whiteboard as it is stored (ART-50): the `{ nodes, edges }` form (the guide's `items` form is
 * turned into it), laid out when the agent gave no positions (the guide asks it not to), so every
 * version has the places the person sees and edits by id keep them. Other types are stored as written.
 */
function storedContent(type: ArtifactType, content: string): string {
  if (type !== 'whiteboard') return content
  const parsed = parseWhiteboardContent(content)
  // A board already in the stored form with its places is kept as written
  const rewrite = parsed.ok && (parsed.laidOut || !/"nodes"\s*:/.test(content))
  return rewrite ? JSON.stringify(parsed.content, null, 2) : content
}

/** A whiteboard's nodes and edges as the agent reads them (read_artifact on a whiteboard). */
function boardText(type: string, content: string): { board?: string } {
  if (type !== 'whiteboard') return {}
  const parsed = parseWhiteboardContent(content)
  return parsed.ok ? { board: describeWhiteboardForAgent(parsed.content) } : {}
}

/** What the formulas of a sheet just written show: the agent named "10 products" where its sheet showed 0. */
function formulaResults(type: string, content: string): { formulas?: string } {
  if (type !== 'sheet') return {}
  const parsed = parseSheetContent(content)
  const formulas = parsed.ok ? describeFormulaResults(parsed.content) : ''
  return formulas ? { formulas } : {}
}

/** A sheet's cells with their computed values, as the person sees them (read_artifact on a sheet). */
function sheetCells(type: string, content: string): { cells?: string } {
  if (type !== 'sheet') return {}
  const parsed = parseSheetContent(content)
  return parsed.ok ? { cells: describeSheetForAgent(parsed.content) } : {}
}

export function buildArtifactToolCallbacks(deps: ArtifactToolDeps): ArtifactsToolCallbacks {
  const service = deps.service ?? getArtifactService()
  const quickstart = deps.quickstart ?? ((type: ArtifactType, request?: ArtifactQuickstartRequest) => defaultArtifactQuickstart(type, undefined, request))
  const checkContent = deps.checkContent ?? defaultArtifactContentCheck
  const designSystem = deps.designSystem ?? (() => lookUpArtifactDesignSystem(deps.workingDirectory()))

  /**
   * ART-32: a deck written without a "theme" gets the design system's; ART-56: a dashboard
   * written without a "brand" gets the design system as its brand. The result says so.
   */
  function themedDeck(type: ArtifactType, content: string): { content: string; note?: string } {
    if (type === 'data') {
      const branded = withDesignSystemDashboardBrand(content, designSystem())
      return branded ? { content: branded.content, note: dashboardBrandNote(branded.name) } : { content }
    }
    if (type !== 'slides') return { content }
    const themed = withDesignSystemDeckTheme(content, designSystem())
    return themed ? { content: themed.content, note: deckThemeNote(themed.name) } : { content }
  }

  async function allowed(type: ArtifactType): Promise<void> {
    const refusal = deps.policy ? await deps.policy(type) : null
    if (refusal) throw new Error(`${refusal} Nothing was written.`)
  }

  async function check(type: ArtifactType, content: string): Promise<void> {
    // ART-24: a page never collects a password for an outside address
    const form = PAGE_TYPES.has(type) ? credentialFormRefusal(content) : null
    if (form) throw new Error(form)
    const result = await checkContent(type, content)
    if (!result.ok) throw new Error(`${result.message} Nothing was written.`)
    // ART-67: an app is checked by building it; the errors (line, column, the lines around) go back
    // to the agent, and the write that follows reuses this build
    if (type === 'app') {
      const built = await buildAppArtifact(content)
      if (!built.ok) throw new Error(`${appBuildErrorText(built.errors)}\nNothing was written: fix these and save the app again.`)
    }
  }

  /** ART-24: only the owner (or anyone, for the person's own artifact) changes an artifact. */
  function assertMayChange(config: ArtifactConfig): void {
    const refusal = artifactChangeRefusal(config, deps.facts(), deps.ownerLabel?.(config.owner))
    if (refusal) throw new Error(refusal)
    // ART-47: a project's status board keeps the page the app made; only its rows change.
    if (isProjectStatusBoard(deps.workspace.rootPath, config)) throw new Error(STATUS_BOARD_PAGE_REFUSAL(config.name))
  }

  /**
   * ART-49: when the person asked this session to change only part of the artifact, the version
   * `next` (built on `base`) may change only that part. Returns what to do once it is written (the
   * guard moves on to the new version), or null when no part is held.
   */
  async function guardSelection(config: ArtifactConfig, base: number, next: string): Promise<((version: number) => void) | null> {
    const sessionId = deps.facts().sessionId
    const held = selectionGuardFor(sessionId, deps.workspace.rootPath, config.id)
    if (!held) return null
    // An older base is refused by the store as stale; its current content then comes back to build on
    if (base < held.version) return null
    if (base > held.version) {
      throw new Error(
        `The person asked to change only part of "${config.name}" (${held.where}) in version ${held.version}, and it has changed since (version ${base}). Nothing was written. Tell them, and ask them to select the part again.`,
      )
    }
    const before = await service.getVersion(deps.workspace, config.id, held.version)
    if ('error' in before) return null
    const check = checkSelectionGuard(held.guard, before.content, next)
    if (!check.ok) throw new Error(selectionGuardRefusal(config.name, held.where, check.detail))
    return (version: number) => moveSelectionGuard(sessionId, held.id, version, check.guard)
  }

  /**
   * The page contract lint (ART-19) of a page version about to be written: blocking findings
   * (size, scripts from outside the kit, dialogs) refuse the write; the rest are kept on the
   * version and go back in the result. An app (ART-73) is linted on its own TSX with the rules that
   * apply to it (`lintAppContract`): its page is the compiler's shell around the kit's libraries.
   */
  function lint(type: ArtifactType, content: string): ArtifactVersionCheck | undefined {
    if (!isPageType(type)) return undefined
    const findings = type === 'app' ? lintAppContract(content) : lintPageContract(content)
    const left = type === 'html' ? templateTextFinding(leftTemplateText(content, deps.docsDir ? { docsDir: deps.docsDir } : {})) : undefined
    if (left) findings.push(left)
    const scripts = missingScriptsFinding(content, deps.workspace.rootPath, existsSync)
    if (scripts) findings.push(scripts)
    const blocking = findings.filter(isBlockingFinding)
    if (blocking.length > 0) throw new Error(contractRefusalText(blocking))
    return { ok: findings.length === 0, checkedAt: new Date().toISOString(), lint: findings }
  }

  /** The lint's words for the result: what it found and the one fix pass (none on the fix pass's own version). */
  function lintText(version: number, versionCheck: ArtifactVersionCheck | undefined, fixPass = false): { check?: string } {
    if (!versionCheck?.lint) return {}
    return { check: contractCheckText(version, versionCheck.lint as Parameters<typeof contractCheckText>[1], { fixPass }) }
  }

  /**
   * Which of this turn's writes of the artifact the next one is (`checkPassOf`): the agent's earlier
   * writes in this turn, each version it wrote plus the writes folded into it (`passes`).
   */
  async function passThisTurn(id: string): Promise<ArtifactCheckPass> {
    const turnId = deps.facts().turnId
    if (!turnId) return 'first'
    const versions = await service.listVersions(deps.workspace, id)
    const writes = versions
      .filter((v) => v.author === 'agent' && v.turnId === turnId)
      .reduce((sum, v) => sum + 1 + (v.passes ?? 0), 0)
    return checkPassOf(writes)
  }

  /**
   * Keeps on the version what the person would see wrong and the passes left (contrast, cut-off or
   * overflowing text from the render check and the deck and design rules): the card shows it.
   */
  async function keepWhatIsLeft(config: ArtifactConfig, version: number, content: string | undefined, rendered: readonly { kind: string; text: string }[]): Promise<void> {
    if (!RENDER_CHECKED_TYPES.has(config.type)) return
    let text = content
    if (text === undefined && (config.type === 'slides' || config.type === 'design')) {
      const saved = await service.getVersion(deps.workspace, config.id, version)
      text = 'content' in saved ? saved.content : undefined
    }
    const left = stickyFindings([...rendered, ...(text !== undefined ? ruleFindings(config.type, text) : [])])
    const recorded = await recordArtifactCheckLeft(deps.workspace.rootPath, config.id, version, left).catch(() => null)
    // Recorded after the write was pushed: the card and the viewer read the version again
    if (recorded && left.length > 0) service.notifyChecked(deps.workspace, config.id, version)
  }

  /**
   * ART-20: the render check of the version just written, kept with it; the result's words and,
   * for a model that sees images, its pictures. Nothing for a type it does not draw.
   */
  async function look(
    config: ArtifactConfig,
    version: number,
    content: string | undefined,
    pass: ArtifactCheckPass,
  ): Promise<{ renderCheck?: string; images?: Array<{ data: string; mimeType: string }> }> {
    const seen = await lookOnce(config, version, content, pass)
    await keepWhatIsLeft(config, version, content, seen.findings)
    return { ...(seen.renderCheck ? { renderCheck: seen.renderCheck } : {}), ...(seen.images ? { images: seen.images } : {}) }
  }

  async function lookOnce(
    config: ArtifactConfig,
    version: number,
    content: string | undefined,
    pass: ArtifactCheckPass,
  ): Promise<{ renderCheck?: string; images?: Array<{ data: string; mimeType: string }>; findings: readonly { kind: string; text: string }[] }> {
    const options = deps.renderCheck
    if (!options || !RENDER_CHECKED_TYPES.has(config.type)) return { findings: [] }
    let text = content
    if (text === undefined) {
      const saved = await service.getVersion(deps.workspace, config.id, version)
      if ('error' in saved) return { findings: [] }
      text = saved.content
    }
    // ART-65: an app is drawn from its built page; a version with none has nothing to look at yet
    if (config.type === 'app') {
      const page = await readArtifactPageContent(deps.workspace.rootPath, config, { n: version, content: text }).catch(() => null)
      if (page === null) return { findings: [] }
      text = page
    }
    // ART-32: colours outside the design system in force, read from the content
    const offSystem = offSystemRenderFinding(config.type, text, designSystem())
    // A sheet whose formulas show #VALUE!, #REF! … looks drawn and fine: its errors are read from its content
    const formula = config.type === 'sheet' ? sheetFormulaFinding(text) : undefined
    const extraFindings = [offSystem, formula].filter((finding): finding is RenderFinding => !!finding)
    const outcome = await runVersionRenderCheck({
      workspaceRootPath: deps.workspace.rootPath,
      id: config.id,
      version,
      type: config.type,
      name: config.name,
      content: text,
      enabled: options.enabled(),
      seesImages: options.seesImages?.(),
      pass,
      ...(options.checker !== undefined ? { checker: options.checker } : {}),
      ...(extraFindings.length > 0 ? { extraFindings } : {}),
    })
    return { renderCheck: outcome.text, findings: outcome.findings, ...(outcome.images.length > 0 ? { images: outcome.images } : {}) }
  }

  /**
   * ART-40: the comments this session was given are answered by the version it just wrote (those
   * it names in `unanswered` stay open). Returns words for the result, or nothing.
   */
  async function answerComments(id: string, n: number, unanswered: readonly string[] | undefined): Promise<{ comments?: string }> {
    const sessionId = deps.facts().sessionId
    if (!sessionId) return {}
    try {
      const { resolved, leftOpen } = await service.answerComments(deps.workspace, id, n, sessionId, deps.conversationText?.() ?? '', unanswered)
      if (resolved.length === 0 && leftOpen.length === 0) return {}
      const refs = (ids: string[]) => ids.map(commentReference).join(', ')
      return {
        comments: [
          resolved.length ? `Version ${n} resolves ${refs(resolved)}.` : '',
          leftOpen.length ? `Left open, as you said: ${refs(leftOpen)}; say why in your reply.` : '',
        ].filter(Boolean).join(' '),
      }
    } catch {
      return {}
    }
  }

  /** The "Recently used design styles" line from the workspace's newest styled artifacts; '' when none or unreadable. */
  async function recentStylesNote(): Promise<string> {
    try {
      const newest = (await service.list(deps.workspace, { type: [...STYLE_NAMING_TYPES] as ArtifactType[], sort: 'updated' })).slice(0, RECENT_DESIGN_ARTIFACTS)
      const styles = await Promise.all(newest.map(async (config) => {
        const saved = await service.getVersion(deps.workspace, config.id).catch(() => null)
        return saved && !('error' in saved) ? designStyleOfContent(config.type, saved.content) : undefined
      }))
      return recentDesignStylesNote(styles)
    } catch {
      return ''
    }
  }

  return {
    async quickstart(type: ArtifactToolType, request?: ArtifactQuickstartRequest) {
      const guide = await quickstart(type, request)
      // A style's card (ART-58) is read beside the guide, so the design system is not repeated with it
      if (request?.style && !request.template) return guide
      // ART-32: the design system in force, and the type's starter from it
      const lookup = designSystem()
      const system = designSystemGuide(type, lookup)
      // Variety across chats: the styles the newest artifacts used, unless a design-system folder is in force (it wins)
      const folderSystem = !!lookup?.found && lookup.found.level !== 'code'
      const recent = !STYLE_NAMING_TYPES.has(type) || folderSystem ? '' : await recentStylesNote()
      return [guide, system, recent].filter(Boolean).join('\n\n')
    },

    async create(input: CreateArtifactToolInput) {
      await allowed(input.type)
      const written0 = input.src !== undefined ? await readSource(input.src, deps.workingDirectory(), deps.workspace.rootPath) : input.content ?? ''
      await check(input.type, written0)
      const deck = themedDeck(input.type, storedContent(input.type, written0))
      const content = deck.content
      const versionCheck = lint(input.type, content)
      const written = await service.create(
        deps.workspace,
        {
          type: input.type,
          name: input.name,
          description: input.description,
          icon: input.icon,
          ...(input.language ? { language: input.language } : {}),
          content,
          ...(versionCheck ? { check: versionCheck } : {}),
        },
        { kind: 'agent', facts: deps.facts() },
      )
      const result = {
        id: written.config.id,
        version: written.version.n,
        type: written.config.type,
        name: written.config.name,
        action: 'created' as const,
        ...(deck.note ? { designSystem: deck.note } : {}),
        ...formulaResults(written.config.type, content),
      }
      const advice =
        dashboardCheck(written.config.type, written.config.name, written.version.n, content, deps.requestText?.()) ??
        deckCheck(written.config.type, written.version.n, content) ??
        designCheck(written.config.type, written.version.n, content)
      const seen = await look(written.config, written.version.n, content, 'first')
      return advice ? { ...result, check: advice, ...seen } : { ...result, ...lintText(written.version.n, versionCheck), ...seen }
    },

    async update(input: UpdateArtifactToolInput) {
      try {
        // First, before any other wait: what the base holds now. A later write of this turn folds
        // into its version and keeps its number, so a write that started on the same base meanwhile
        // is told apart by this digest and comes back as stale_base (`updateArtifact`'s `baseDigest`)
        const baseDigest = await service
          .getVersion(deps.workspace, input.id, input.base)
          .then((read) => ('content' in read ? read.version.digest : undefined))
          .catch(() => undefined)
        const current = await service.get(deps.workspace, input.id)
        // A sheet's edits address cells (ART-43), a design's target frames by id (ART-42): applied
        // to the base version here and written as its content on that base, so the version changes
        // only what they name and a newer version still comes back as stale_base.
        const structured =
          current?.type === 'sheet' && input.edits?.some((edit) => isSheetCellPath(edit.old))
            ? { what: 'cell', format: 'sheet', apply: sheetEdits }
            : current?.type === 'design' && input.edits?.some((edit) => isDesignFramePath(edit.old))
              ? { what: 'frame', format: 'design', apply: designEdits }
              : current?.type === 'whiteboard' && input.edits?.some((edit) => isWhiteboardPath(edit.old))
                ? { what: 'board', format: 'whiteboard', apply: whiteboardEdits }
                : current?.type === 'slides' && input.edits?.some((edit) => !!edit.slide)
                  ? { what: 'slide', format: 'canvas JSON', apply: slideEdits }
                  : null
        if (current && structured && input.edits) {
          assertMayChange(current)
          await allowed(current.type)
          const base = await service.getVersion(deps.workspace, input.id, input.base)
          if ('error' in base) throw new Error(`Version ${input.base} of "${current.name}" cannot be read; its current version is ${current.currentVersion}.`)
          const applied = structured.apply(base.content, input.edits)
          if (!applied.ok) {
            throw new Error(
              applied.unreadable
                ? `Version ${input.base} is not in the ${structured.format} format (${applied.error}); give the whole content instead.`
                : `The ${structured.what} edits do not apply: ${applied.error}. Nothing was written.`,
            )
          }
          await check(current.type, applied.content)
          const guarded = await guardSelection(current, input.base, applied.content)
          const structuredPass = await passThisTurn(input.id)
          const written = await service.update(
            deps.workspace,
            input.id,
            { base: input.base, content: applied.content, changeNote: input.changeNote, fold: true, ...(baseDigest ? { baseDigest } : {}) },
            { kind: 'agent', facts: deps.facts() },
          )
          guarded?.(written.version.n)
          const answered = await answerComments(written.config.id, written.version.n, input.unanswered)
          const structuredSeen = await look(written.config, written.version.n, applied.content, structuredPass)
          const structuredCheck =
            deckCheck(written.config.type, written.version.n, applied.content, structuredPass) ??
            designCheck(written.config.type, written.version.n, applied.content, structuredPass)
          return {
            id: written.config.id,
            version: written.version.n,
            type: written.config.type,
            name: written.config.name,
            action: 'updated' as const,
            ...(written.folded ? { versionNote: foldedVersionNote(written.version.n) } : {}),
            ...answered,
            ...formulaResults(written.config.type, applied.content),
            ...(structuredCheck ? { check: structuredCheck } : {}),
            ...structuredSeen,
          }
        }
        let guarded: ((version: number) => void) | null = null
        let versionCheck: ArtifactVersionCheck | undefined
        let pass: ArtifactCheckPass = 'first'
        let deckNote: string | undefined
        if (current) {
          assertMayChange(current)
          await allowed(current.type)
          let next: string | undefined
          if (input.content !== undefined) {
            next = input.content
            const deck = themedDeck(current.type, storedContent(current.type, input.content))
            deckNote = deck.note
            input = { ...input, content: deck.content }
            guarded = await guardSelection(current, input.base, input.content!)
          } else if (input.edits !== undefined && input.base === current.currentVersion) {
            // The version the edits would write is checked too; edits that do not apply are left
            // for the store to refuse with its own message.
            const base = await service.getVersion(deps.workspace, input.id, input.base)
            const applied = 'content' in base ? applyTextEdits(base.content, input.edits) : null
            if (applied?.ok) next = applied.content
          }
          if (next !== undefined) {
            await check(current.type, next)
            versionCheck = lint(current.type, next)
            // ART-49: edits held to a selected part (the content path is checked above)
            if (input.content === undefined) guarded = await guardSelection(current, input.base, next)
          }
          // The agent already wrote this artifact in this turn: this update is a fix pass (`fix-passes.ts`)
          pass = await passThisTurn(input.id)
        }
        const written = await service.update(
          deps.workspace,
          input.id,
          {
            base: input.base,
            ...(input.content !== undefined ? { content: input.content } : {}),
            ...(input.edits !== undefined ? { edits: input.edits } : {}),
            changeNote: input.changeNote,
            ...(versionCheck ? { check: versionCheck } : {}),
            fold: true,
            ...(baseDigest ? { baseDigest } : {}),
          },
          { kind: 'agent', facts: deps.facts() },
        )
        guarded?.(written.version.n)
        const answered = await answerComments(written.config.id, written.version.n, input.unanswered)
        const result = {
          id: written.config.id,
          version: written.version.n,
          type: written.config.type,
          name: written.config.name,
          action: 'updated' as const,
          ...(written.folded ? { versionNote: foldedVersionNote(written.version.n) } : {}),
          ...answered,
          ...(deckNote ? { designSystem: deckNote } : {}),
        }
        const seen = await look(written.config, written.version.n, undefined, pass)
        if (written.config.type === 'sheet') {
          const sheet = await service.getVersion(deps.workspace, written.config.id, written.version.n)
          return { ...result, ...('content' in sheet ? formulaResults('sheet', sheet.content) : {}), ...seen }
        }
        // The contract lint's words, for html and app (ART-73) alike (see `lint`)
        if (isPageType(written.config.type)) return { ...result, ...lintText(written.version.n, versionCheck, pass !== 'first'), ...seen }
        if (written.config.type !== 'data' && written.config.type !== 'slides' && written.config.type !== 'design') return { ...result, ...seen }
        const saved = await service.getVersion(deps.workspace, written.config.id, written.version.n)
        const advice =
          'content' in saved
            ? (dashboardCheck(written.config.type, written.config.name, written.version.n, saved.content, deps.requestText?.(), pass) ??
              deckCheck(written.config.type, written.version.n, saved.content, pass) ??
              designCheck(written.config.type, written.version.n, saved.content, pass))
            : null
        return advice ? { ...result, check: advice, ...seen } : { ...result, ...seen }
      } catch (error) {
        if (error instanceof ArtifactStaleError) {
          return { stale_base: true as const, id: input.id, base: error.base, currentVersion: error.current.n, content: error.content }
        }
        throw error
      }
    },

    async read(id: string, version?: number) {
      const result = await service.getVersion(deps.workspace, id, version)
      if ('error' in result) {
        throw new Error(`Version ${result.version} of artifact "${id}" cannot be read; its current version is ${result.config.currentVersion}.`)
      }
      // ART-24: another session's, an imported or a person-written version is handed over as data
      const reason = untrustedReadReason(result.config, result.version, deps.facts())
      return {
        artifact: {
          ...summary(result.config),
          ...(result.config.language ? { language: result.config.language } : {}),
          owner: result.config.owner,
          createdAt: result.config.createdAt,
        },
        version: {
          n: result.version.n,
          createdAt: result.version.createdAt,
          author: result.version.author,
          ...(result.version.changeNote ? { changeNote: result.version.changeNote } : {}),
          sizeBytes: result.version.sizeBytes,
        },
        content: reason ? wrapUntrustedArtifactContent(result.content, result.config, result.version.n, reason) : result.content,
        ...(reason ? { untrusted: reason } : {}),
        ...sheetCells(result.config.type, result.content),
        ...boardText(result.config.type, result.content),
      }
    },

    async list(filters) {
      const facts = deps.facts()
      // A thread (or the coordinator) sees its project's artifacts unless it names another project.
      const projectId = filters.projectId ?? facts.thread?.projectId ?? facts.coordinatorOf
      const list = await service.list(deps.workspace, {
        ...(projectId ? { projectId } : {}),
        ...(filters.threadId ? { threadId: filters.threadId } : {}),
        ...(filters.type ? { type: filters.type } : {}),
        ...(filters.query ? { query: filters.query } : {}),
      })
      return list.map(summary)
    },

    async delete(id: string) {
      if (!deps.isAttended()) {
        return { deleted: false, message: 'No one is here to confirm a delete in this run (a scheduled task, an automation or a thread), so nothing was deleted.' }
      }
      const config = await service.get(deps.workspace, id)
      if (!config) return { deleted: false, message: `There is no artifact "${id}".` }
      const yes = 'Delete it'
      const confirmed = await deps.confirm(
        `Delete the artifact "${config.name}" and all ${config.currentVersion} of its versions? This cannot be undone.`,
        yes,
        'Keep it',
      )
      if (!confirmed) return { deleted: false, message: `The person kept "${config.name}"; nothing was deleted.` }
      await service.delete(deps.workspace, id)
      return { deleted: true, message: `Deleted "${config.name}" (${id}) and its versions.` }
    },

    // ART-36: the agent's export. The approval (a folder export asks like a file write, a Library
    // copy asks too) is the permission check's, before this runs; the format list, the secret
    // check and "never overwrite" are export's own, the same as for the person's Export menu.
    ...(deps.exportPolicy
      ? {
          async export(input: ExportArtifactToolInput) {
            const facts = deps.facts()
            const result = await exportArtifact(
              {
                id: input.id,
                format: input.format as Parameters<typeof exportArtifact>[0]['format'],
                destination: input.destination,
                ...(typeof input.version === 'number' ? { version: input.version } : {}),
                ...(input.destination === 'folder' ? { folder: input.path } : {}),
                session: { id: facts.sessionId, name: deps.sessionName?.() || facts.sessionId },
              },
              { workspace: deps.workspace, service, policy: deps.exportPolicy!() },
            )
            return {
              id: result.id,
              name: result.name,
              version: result.version,
              format: result.format,
              destination: input.destination,
              files: result.files.map((file) => ({ name: file.name, ...(file.path ? { path: file.path } : {}), sizeBytes: file.sizeBytes })),
            }
          },
        }
      : {}),

    async writeData(id: string, patch: ArtifactDataToolPatch) {
      const config = await service.get(deps.workspace, id)
      if (!config) throw new Error(`There is no artifact "${id}".`)
      if (!DATA_TYPES.has(config.type)) {
        throw new Error(`write_artifact_data works on html and data artifacts; "${config.name}" is a ${config.type} artifact.`)
      }
      assertMayChange(config)
      // ART-23: a data store is part of what a page shows and exports, so no credential goes in
      assertNoSecretInData(patch, id)
      const { applyDataPatchAt, loadPageConfig, writePageData } = await import('@nexgile/shared/pages')
      const paths = artifactPaths(deps.workspace.rootPath, id)
      // A page's artifact (ART-10): write_page_data's write, which also stamps page.json so the
      // page view and its refresh status follow.
      const applied = loadPageConfig(deps.workspace.rootPath, id)
        ? (await writePageData(deps.workspace.rootPath, id, patch)).result
        : await applyDataPatchAt(
          { dbPath: join(paths.data, 'store.sqlite'), snapshotPath: join(paths.data, 'snapshot.json') },
          patch,
        )
      service.notifyData(deps.workspace, config)
      if (loadPageConfig(deps.workspace.rootPath, id)) deps.onPageDataWritten?.(id)
      return { kvCount: applied.kvCount, seriesCount: applied.seriesCount, generatedAt: applied.generatedAt }
    },

    async readRows(id: string, collection?: string) {
      const config = await service.get(deps.workspace, id)
      if (!config) throw new Error(`There is no artifact "${id}".`)
      const read = await service.readRows(deps.workspace, id, collection)
      const collections = read.collections.map((c) => ({ name: c.name, count: c.rows.length }))
      // ART-24: what people typed into a page is data, whoever owns it
      const rows = wrapUntrustedArtifactRows(JSON.stringify(read.collections, null, 2), config, read.rev)
      return { id, rev: read.rev, rows, collections }
    },

    async writeRows(id: string, ops: ArtifactRowToolOp[]) {
      const config = await service.get(deps.workspace, id)
      if (!config) throw new Error(`There is no artifact "${id}".`)
      if (!isPageType(config.type)) {
        throw new Error(`write_rows works on html artifacts and apps (pages); "${config.name}" is a ${config.type} artifact.`)
      }
      // ART-46: the owner, or any session of the artifact's project (rows shared with the project)
      const refusal = artifactRowsRefusal(config, deps.facts(), deps.ownerLabel?.(config.owner))
      if (refusal) throw new Error(refusal)
      // ART-47: only the project's coordinator writes its status board's rows (the app keeps the rest).
      if (!deps.facts().coordinatorOf && isProjectStatusBoard(deps.workspace.rootPath, config)) {
        throw new Error(statusBoardRowsRefusal(config.name, !!deps.facts().thread))
      }
      return service.writeRows(deps.workspace, id, rowWritesOf(ops), 'agent')
    },
  }
}

/**
 * `write_rows` ops (`{ add: {...} }`) as the store's writes (`{ op: 'add', ... }`). Anything else
 * is passed on as it is, so the store's check names the write that is not one.
 */
export function rowWritesOf(ops: unknown): ArtifactRowWrite[] {
  if (!Array.isArray(ops)) return ops as ArtifactRowWrite[]
  return ops.map((op) => {
    if (!op || typeof op !== 'object' || Array.isArray(op)) return op
    const keys = Object.keys(op as Record<string, unknown>)
    if (keys.length !== 1 || !['add', 'set', 'update', 'delete'].includes(keys[0]!)) return op
    const body = (op as Record<string, unknown>)[keys[0]!]
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { op: keys[0] }
    return { ...(body as Record<string, unknown>), op: keys[0] }
  }) as ArtifactRowWrite[]
}

/** Bare tool name (`mcp__session__create_artifact` → `create_artifact`). */
function bareToolName(toolName: string): string {
  return toolName.replace(/^mcp__session__/, '').replace(/^session__/, '')
}

/**
 * What an artifact tool call wrote, read from its result (ART-13): the server
 * records it on the tool's message so the chat card (ART-21) follows the
 * result, never the model's text. Null for any other tool, a failure or a read.
 */
export function artifactRefFromToolResult(toolName: string, result: string, isError: boolean): ArtifactToolRef | null {
  if (isError) return null
  const name = bareToolName(toolName)
  if (name !== 'create_artifact' && name !== 'update_artifact') return null
  try {
    const parsed = JSON.parse(result) as Partial<ArtifactToolRef> & { action?: string }
    if (typeof parsed.id !== 'string' || typeof parsed.version !== 'number') return null
    return {
      id: parsed.id,
      version: parsed.version,
      action: name === 'create_artifact' ? 'created' : 'updated',
      ...(typeof parsed.type === 'string' ? { type: parsed.type as ArtifactType } : {}),
      ...(typeof parsed.name === 'string' ? { name: parsed.name } : {}),
    }
  } catch {
    return null
  }
}

/**
 * The dashboard check of a data artifact's saved version (ART-34): what it holds and what to fix,
 * as advice for the agent. Null for other types, or when the content does not compile. With the
 * person's request, a figure it gives that the dashboard does not show is a finding (ART-62).
 */
export function dashboardCheck(type: string, name: string, version: number, content: string, request?: string, pass: ArtifactCheckPass = 'first'): string | null {
  if (type !== 'data') return null
  try {
    const compiled = compileDataArtifact(JSON.parse(content), name)
    return dashboardCheckText(version, compiled, checkDashboard(compiled, request), { fixPass: pass !== 'first' })
  } catch {
    return null
  }
}

/** The delete's ref, from its input (its result is text). */
export function artifactRefFromDelete(toolName: string, input: Record<string, unknown> | undefined, isError: boolean): ArtifactToolRef | null {
  if (isError || bareToolName(toolName) !== 'delete_artifact' || typeof input?.id !== 'string') return null
  return { id: input.id, version: 0, action: 'deleted' }
}

/** The referrer a chat card registers its version under (ART-21): one per tool message. */
export function artifactCardReferrer(sessionId: string, messageId: string): string {
  return `chat:${sessionId}:${messageId}`
}

/**
 * Registers the version a chat card shows (ART-21), so pruning (ART-07) never removes it.
 * Best effort: a failure (the artifact was deleted meanwhile) leaves the card to say so.
 */
export async function referenceArtifactCardVersion(
  workspaceRootPath: string,
  sessionId: string,
  messageId: string,
  ref: ArtifactToolRef,
): Promise<boolean> {
  if (ref.action === 'deleted' || ref.version < 1) return false
  try {
    await setArtifactVersionReference(workspaceRootPath, ref.id, artifactCardReferrer(sessionId, messageId), ref.version)
    return true
  } catch {
    return false
  }
}
