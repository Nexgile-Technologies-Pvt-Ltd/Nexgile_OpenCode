/**
 * What each artifact type exports to (ART-36, #269), and where an export can go. Pure and
 * browser-safe: the viewer's Export menu, the workspace server's export builder and the agent's
 * `export_artifact` tool all read this one map.
 *
 * | Type | Formats |
 * | --- | --- |
 * | doc | Markdown, PDF, DOCX, HTML |
 * | code | the file itself |
 * | html | HTML (offline, kit inlined), PDF |
 * | svg | SVG, PNG |
 * | mermaid | SVG, PNG, `.mmd` |
 * | slides | PPTX, PDF, PNG per slide |
 * | design | PNG, SVG (per frame), PDF (a page per frame, its size), PPTX |
 * | sheet | XLSX (formulas kept), CSV (per sheet) |
 * | data | PNG, SVG per chart, CSV per table |
 * | whiteboard | PNG, SVG, PDF |
 * | app | HTML (its built page, offline), PDF, the `.tsx` source (ART-74 may add more) |
 */

import type { ArtifactType } from '@nexgile/core/types'
import { codeFileExtension } from './code-extensions.ts'

/** A format an artifact exports to. `file` is a code artifact's own file (`.py`, `.ts`, …), an app's `.tsx`. */
export const ARTIFACT_EXPORT_FORMATS = ['md', 'pdf', 'docx', 'html', 'file', 'svg', 'png', 'mmd', 'pptx', 'xlsx', 'csv'] as const
export type ArtifactExportFormat = (typeof ARTIFACT_EXPORT_FORMATS)[number]

/** Each type's formats, in the order the Export menu lists them. */
export const ARTIFACT_EXPORTS: Readonly<Record<ArtifactType, readonly ArtifactExportFormat[]>> = {
  doc: ['md', 'pdf', 'docx', 'html'],
  code: ['file'],
  html: ['html', 'pdf'],
  svg: ['svg', 'png'],
  mermaid: ['svg', 'png', 'mmd'],
  slides: ['pptx', 'pdf', 'png'],
  design: ['png', 'svg', 'pdf', 'pptx'],
  sheet: ['xlsx', 'csv'],
  data: ['png', 'svg', 'csv'],
  whiteboard: ['png', 'svg', 'pdf'],
  app: ['html', 'pdf', 'file'],
}

/**
 * Where an export goes: `download` is Save as… (the system dialog, or the bytes handed back to
 * the caller), `library` a copy in the project's Library naming its artifact and version, `folder`
 * a folder the person (or, with approval, the agent) names.
 */
export const ARTIFACT_EXPORT_DESTINATIONS = ['download', 'library', 'folder'] as const
export type ArtifactExportDestination = (typeof ARTIFACT_EXPORT_DESTINATIONS)[number]

/** The formats `type` exports to (none for a type this map does not know). */
export function artifactExportFormats(type: string): readonly ArtifactExportFormat[] {
  return (ARTIFACT_EXPORTS as Record<string, readonly ArtifactExportFormat[]>)[type] ?? []
}

export function isArtifactExportFormat(type: string, format: string): format is ArtifactExportFormat {
  return (artifactExportFormats(type) as readonly string[]).includes(format)
}

/** The language of an artifact's own file: a code artifact's, `tsx` for an app (ART-65). */
export function artifactFileLanguage(type: string, language?: string): string | undefined {
  return type === 'app' ? 'tsx' : language
}

/** The extension of the file a format writes (`file`: the code's language, `.txt` when unknown). */
export function artifactExportExtension(format: ArtifactExportFormat, language?: string): string {
  return format === 'file' ? codeFileExtension(language) : format
}

/**
 * The name ART-37's `artifacts.export.formats` gives this export: the format, or for a code
 * artifact's own file its extension (as the Download button is checked).
 */
export function artifactExportPolicyFormat(format: ArtifactExportFormat, language?: string): string {
  return artifactExportExtension(format, language).toLowerCase()
}

const MIME: Record<string, string> = {
  md: 'text/markdown',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  html: 'text/html',
  svg: 'image/svg+xml',
  png: 'image/png',
  mmd: 'text/plain',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  json: 'application/json',
}

/** The MIME type of a file with `extension` (text/plain for source files). */
export function artifactExportMime(extension: string): string {
  return MIME[extension.toLowerCase()] ?? 'text/plain'
}

/** Formats that write text (the rest are bytes). */
export function isTextExportExtension(extension: string): boolean {
  return !['pdf', 'docx', 'png', 'pptx', 'xlsx'].includes(extension.toLowerCase())
}

/** What one export of a type writes several of: a PNG per slide, a CSV per sheet, an SVG per chart. */
export type ArtifactExportPart = 'slide' | 'frame' | 'sheet' | 'chart' | 'table'

/** Whether this export writes a file per part, and of which part (null: one file). */
export function artifactExportPart(type: string, format: ArtifactExportFormat): ArtifactExportPart | null {
  if (type === 'slides' && format === 'png') return 'slide'
  if (type === 'design' && (format === 'png' || format === 'svg')) return 'frame'
  if (type === 'sheet' && format === 'csv') return 'sheet'
  if (type === 'data' && (format === 'png' || format === 'svg')) return 'chart'
  if (type === 'data' && format === 'csv') return 'table'
  return null
}

/**
 * The formats the workspace server builds on its own; the others (PDF, PNG, drawn SVG, PPTX)
 * need the desktop app's renderer host (`setArtifactVisualExporter`), which draws them as the
 * viewer shows them.
 */
export function isServerBuiltExport(type: string, format: ArtifactExportFormat): boolean {
  switch (format) {
    case 'md':
    case 'html':
    case 'file':
    case 'mmd':
    case 'docx':
    case 'xlsx':
    case 'csv':
      return true
    case 'svg':
      // An svg artifact's file is its own (sanitized) content; the other types' SVG is drawn
      return type === 'svg'
    default:
      return false
  }
}

/**
 * A file name from an artifact's name: what a file system takes, at most 80 characters
 * ("Q3 review" → "Q3 review.pdf"; a part's label after it: "Q3 review - slide 2.png").
 */
export function artifactExportFileName(name: string, extension: string, part?: string): string {
  const clean = (text: string) => text
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const base = clean(name).slice(0, 80).replace(/[. ]+$/, '') || 'artifact'
  const suffix = part ? clean(part).slice(0, 60) : ''
  if (extension === 'Dockerfile') return suffix ? `${base} - ${suffix} - Dockerfile` : 'Dockerfile'
  return `${base}${suffix ? ` - ${suffix}` : ''}.${extension}`
}

/** What Copy puts on the clipboard: Markdown for a doc, the source for code, a PNG for visual types. */
export type ArtifactCopyKind = 'markdown' | 'source' | 'png'

export function artifactCopyKind(type: string): ArtifactCopyKind {
  switch (type) {
    case 'doc':
      return 'markdown'
    case 'svg':
    case 'mermaid':
    case 'slides':
    case 'design':
    case 'data':
    case 'whiteboard':
      return 'png'
    default:
      // code, html, sheet, app (its TSX): the text as written
      return 'source'
  }
}

/** One file an export wrote, as the RPC and the tool return it. */
export interface ArtifactExportFileInfo {
  name: string
  mime: string
  sizeBytes: number
  /** Where it was written (library and folder destinations). */
  path?: string
  /** The bytes, base64 (the download destination: the caller saves them where the person picks). */
  base64?: string
}

/** An export as the Export menu asks for it (the RPC; the agent's tool asks the same). */
export interface ArtifactExportRequest {
  id: string
  /** The version; the current one when left out. */
  version?: number
  format: ArtifactExportFormat
  destination: ArtifactExportDestination
  /** `folder`: an absolute path of a folder that exists. */
  folder?: string
  /** `library`: the project (id or slug); the artifact's own project when left out. */
  project?: string
}

/** What Copy puts on the clipboard. */
export type ArtifactCopyResult =
  | { kind: 'markdown' | 'source'; text: string }
  | { kind: 'png'; base64: string; width?: number; height?: number }

/** What an export did. */
export interface ArtifactExportResult {
  id: string
  name: string
  version: number
  format: ArtifactExportFormat
  destination: ArtifactExportDestination
  files: ArtifactExportFileInfo[]
  /** The Library item a `library` export added or gave a version (one per file). */
  libraryIds?: string[]
}
