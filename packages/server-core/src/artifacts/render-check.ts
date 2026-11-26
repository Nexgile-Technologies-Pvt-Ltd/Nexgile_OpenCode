/**
 * The render check of an artifact version (ART-20, #253): the agent's one look before it replies.
 *
 * After each create and update of a visual artifact (html, app, svg, mermaid, slides, design, data, sheet,
 * whiteboard) the version is drawn at 390 and 1280 px in light and dark by the host
 * (`setArtifactRenderChecker`: Electron main, `apps/electron/src/main/artifact-render-check.ts`,
 * sealed windows with no network). Its pictures and findings are kept with the version
 * (`recordArtifactRenderCheck`: the Checks tab shows them) and go back in the tool's result: the
 * findings for every model, the pictures only for one that sees images.
 *
 * One look per write, and the fix passes of `@nexgile/shared/artifacts/fix-passes`: the first write's
 * findings go back once; the fix pass is checked too, and only its contrast or cut-off text gets one
 * more pass; what the pass after that finds is only reported, so the check never loops.
 * With the check off (Settings → Artifacts, or the organisation's `artifacts.renderCheck`), with no
 * host drawing, or when the drawing fails, the version is saved and the result says "not checked".
 */

import type { ArtifactRenderCheck, ArtifactType } from '@nexgile/core/types'
import {
  renderCheckSkippedText,
  renderCheckText,
  type RenderCheckResult,
  type RenderFinding,
  type RenderCheckSkip,
} from '@nexgile/shared/artifacts/render-check'
import type { ArtifactCheckPass } from '@nexgile/shared/artifacts/fix-passes'
import { recordArtifactRenderCheck } from '@nexgile/shared/artifacts/store'
import { parseSheetContent, sheetFormulaErrors } from '@nexgile/shared/artifact-types/sheet'

/** The types the render check draws: everything the viewer draws as a picture (not doc or code). */
export const RENDER_CHECKED_TYPES: ReadonlySet<ArtifactType> = new Set<ArtifactType>([
  'html',
  'svg',
  'mermaid',
  'slides',
  'design',
  'data',
  'sheet',
  'whiteboard',
  // ART-65: an app is drawn from its built page, as an html page is
  'app',
])

/**
 * A sheet's formulas that show an error, read from its content: the drawing shows `#VALUE!` in a
 * cell as text, so nothing the renders measure would find it. Undefined when every formula computes.
 */
export function sheetFormulaFinding(content: string): RenderFinding | undefined {
  const parsed = parseSheetContent(content)
  if (!parsed.ok) return undefined
  const text = sheetFormulaErrors(parsed.content)
  return text ? { kind: 'formula', text } : undefined
}

export interface ArtifactRenderCheckRequest {
  type: ArtifactType
  name: string
  content: string
}

/** Draws a version and lints it; throws when it cannot draw at all. */
export type ArtifactRenderChecker = (request: ArtifactRenderCheckRequest) => Promise<RenderCheckResult>

let installed: ArtifactRenderChecker | null = null

/** The desktop app installs its checker at startup; null removes it. */
export function setArtifactRenderChecker(checker: ArtifactRenderChecker | null): void {
  installed = checker
}

export function getArtifactRenderChecker(): ArtifactRenderChecker | null {
  return installed
}

export interface VersionRenderCheckInput {
  workspaceRootPath: string
  id: string
  version: number
  type: ArtifactType
  name: string
  content: string
  /** The setting and the organisation's switch together (`policy.renderCheck`). */
  enabled: boolean
  /** The session's model sees images (absent: unknown, so it gets them). */
  seesImages?: boolean
  /** This version is the agent's one fix pass (a later pass); `pass` says which, and wins. */
  fixPass?: boolean
  /** Which of the turn's writes of the artifact this is (`checkPassOf`). */
  pass?: ArtifactCheckPass
  /** For tests; else the installed checker. */
  checker?: ArtifactRenderChecker | null
  /**
   * Findings read from the content rather than the drawing, added to what the drawing finds
   * (ART-32: colours outside the design system in force). Reported only when the version is drawn.
   */
  extraFindings?: readonly RenderFinding[]
}

export interface VersionRenderCheckOutcome {
  /** The result's line(s). */
  text: string
  /** What the drawing found (empty when it was not drawn). */
  findings: readonly RenderFinding[]
  images: Array<{ data: string; mimeType: string }>
  record: ArtifactRenderCheck
}

const pictureFile = (width: number, theme: string) => `${width}-${theme}.jpg`

/** Runs the check of one version, keeps it with the version and returns the result's words. Never throws. */
export async function runVersionRenderCheck(input: VersionRenderCheckInput): Promise<VersionRenderCheckOutcome> {
  const checker = input.checker === undefined ? installed : input.checker
  const now = () => new Date().toISOString()

  const skipped = async (why: RenderCheckSkip, detail?: string): Promise<VersionRenderCheckOutcome> => {
    const record: ArtifactRenderCheck = {
      status: why,
      checkedAt: now(),
      findings: [],
      pictures: [],
      ...(detail ? { detail } : {}),
    }
    await recordArtifactRenderCheck(input.workspaceRootPath, input.id, input.version, record).catch(() => null)
    return { text: renderCheckSkippedText(input.version, why, detail), findings: [], images: [], record }
  }

  if (!input.enabled) return skipped('off')
  if (!checker) return skipped('unavailable')

  let result: RenderCheckResult
  try {
    result = await checker({ type: input.type, name: input.name, content: input.content })
  } catch (error) {
    return skipped('failed', error instanceof Error ? error.message.split('\n')[0] : String(error))
  }
  if (input.extraFindings?.length) result = { ...result, findings: [...result.findings, ...input.extraFindings] }
  const pass: ArtifactCheckPass = input.pass ?? (input.fixPass ? 'last' : 'first')

  const record: ArtifactRenderCheck = {
    status: 'checked',
    checkedAt: now(),
    ms: result.ms,
    findings: result.findings.map((finding) => ({ kind: finding.kind, text: finding.text })),
    pictures: result.pictures.map((picture) => ({
      width: picture.width,
      theme: picture.theme,
      file: pictureFile(picture.width, picture.theme),
      height: picture.height,
      pageHeight: picture.pageHeight,
    })),
    ...(pass !== 'first' && result.findings.length > 0 ? { fixPass: true } : {}),
  }
  await recordArtifactRenderCheck(
    input.workspaceRootPath,
    input.id,
    input.version,
    record,
    result.pictures.map((picture) => ({ file: pictureFile(picture.width, picture.theme), bytes: Buffer.from(picture.data, 'base64') })),
  ).catch(() => null)
  const report = renderCheckText(input.version, result, { seesImages: input.seesImages !== false, pass })
  return { text: report.text, findings: result.findings, images: report.images, record }
}
