/**
 * The artifact renderer registry (ART-16, #249).
 *
 * Every artifact opens in one viewer whatever its type: the viewer draws the header, the
 * version control, the theme and zoom controls and the states (loading, unknown type, too
 * large, unreadable, deleted), and hands the content to the renderer registered for the
 * artifact's type. Each type issue registers its own renderer:
 *
 * ```ts
 * import { registerArtifactRenderer } from '@nexgile/ui/artifacts/registry'
 * registerArtifactRenderer('doc', DocArtifactRenderer, { label: 'Document' })
 * ```
 *
 * A registration module is imported once by the app (in the Electron renderer:
 * `apps/electron/src/renderer/components/artifacts/renderers/index.ts`), so a type is known
 * everywhere the viewer runs: the full page view, the side panel and the chat card.
 *
 * A type with no renderer shows the viewer's designed "can't show this type" state with
 * Download, never a blank pane.
 */

import type { ComponentType } from 'react'
import { useSyncExternalStore } from 'react'

/**
 * The types an artifact can have (ART-07, #240). Kept as a string union here so this file
 * has no dependency on the store; it matches `ArtifactType` in `@nexgile/core/types`.
 */
export type ArtifactRendererType =
  | 'doc'
  | 'code'
  | 'html'
  | 'svg'
  | 'mermaid'
  | 'slides'
  | 'design'
  | 'sheet'
  | 'data'
  | 'whiteboard'

/** Every type the store knows, in the order the gallery's filter lists them. */
export const ARTIFACT_RENDERER_TYPES: readonly ArtifactRendererType[] = [
  'doc',
  'code',
  'html',
  'svg',
  'mermaid',
  'slides',
  'design',
  'sheet',
  'data',
  'whiteboard',
]

/** What a renderer is told about the artifact: the fields of `ArtifactConfig` it may use. */
export interface ArtifactRendererArtifact {
  id: string
  type: string
  name: string
  description?: string
  icon?: string
  /** A code artifact's language. */
  language?: string
  currentVersion: number
}

/** What a renderer is told about the version it draws: the fields of `ArtifactVersion` it may use. */
export interface ArtifactRendererVersion {
  n: number
  createdAt: number | string
  author: 'agent' | 'user'
  digest: string
  sizeBytes: number
}

/** Where the renderer is drawn. The panel and the card are narrower; the card is not interactive. */
export type ArtifactRenderSurface = 'viewer' | 'panel' | 'card'

/** `'fit'` fits the content to the viewer's width; a number is a scale, 1 for 100%. */
export type ArtifactZoom = 'fit' | number

export interface ArtifactRendererProps {
  workspaceId: string
  artifact: ArtifactRendererArtifact
  version: ArtifactRendererVersion
  /** The version's content: the text the store holds for it (HTML, Markdown, JSON, source…). */
  content: string
  /** The artifact's own theme, from the viewer's light/dark switch (ART-12), not the app's. */
  theme: 'light' | 'dark'
  zoom: ArtifactZoom
  surface: ArtifactRenderSurface
  /** True on the latest version: an older version is read-only. */
  isLatest: boolean
  /**
   * The person edits the content directly (ART-39, #272). Present only where editing is
   * allowed (the latest version, in the viewer or panel). The renderer sends the whole new
   * content; the viewer writes it as a new version with the person as author.
   */
  onEdit?: (nextContent: string) => void | Promise<void>
}

export interface ArtifactRendererOptions {
  /** A short label for the type, shown in the "can't show this type" state and menus. */
  label?: string
  /**
   * The file extension Download saves the content as (no dot). Defaults to the type's own
   * (`ARTIFACT_DOWNLOAD_EXTENSIONS`).
   */
  extension?: string
}

export interface ArtifactRendererRegistration extends ArtifactRendererOptions {
  type: string
  component: ComponentType<ArtifactRendererProps>
}

/** The extension Download uses for a type no registration overrides. */
export const ARTIFACT_DOWNLOAD_EXTENSIONS: Record<ArtifactRendererType, string> = {
  doc: 'md',
  code: 'txt',
  html: 'html',
  svg: 'svg',
  mermaid: 'mmd',
  slides: 'json',
  design: 'json',
  sheet: 'json',
  data: 'json',
  whiteboard: 'json',
}

const registrations = new Map<string, ArtifactRendererRegistration>()
const listeners = new Set<() => void>()
let snapshot = 0

function emit(): void {
  snapshot++
  for (const listener of listeners) listener()
}

/**
 * Register the renderer for `type`. A later registration for the same type replaces the
 * earlier one (a type issue can replace a placeholder). Returns a function that removes this
 * registration, if it is still the current one.
 */
export function registerArtifactRenderer(
  type: string,
  component: ComponentType<ArtifactRendererProps>,
  options: ArtifactRendererOptions = {},
): () => void {
  if (!type || typeof type !== 'string') throw new Error('registerArtifactRenderer: type is required')
  const registration: ArtifactRendererRegistration = { type, component, ...options }
  registrations.set(type, registration)
  emit()
  return () => {
    if (registrations.get(type) === registration) {
      registrations.delete(type)
      emit()
    }
  }
}

/** The registration for `type`, or undefined when no renderer is registered for it. */
export function getArtifactRenderer(type: string): ArtifactRendererRegistration | undefined {
  return registrations.get(type)
}

/** The types with a renderer, in registration order. */
export function registeredArtifactTypes(): string[] {
  return [...registrations.keys()]
}

/** The extension Download saves an artifact of `type` (and, for code, `language`) as. */
export function artifactDownloadExtension(type: string, language?: string): string {
  const registered = registrations.get(type)?.extension
  if (registered) return registered
  if (type === 'code' && language) return CODE_EXTENSIONS[language.toLowerCase()] ?? 'txt'
  return (ARTIFACT_DOWNLOAD_EXTENSIONS as Record<string, string>)[type] ?? 'txt'
}

const CODE_EXTENSIONS: Record<string, string> = {
  typescript: 'ts',
  ts: 'ts',
  tsx: 'tsx',
  javascript: 'js',
  js: 'js',
  jsx: 'jsx',
  python: 'py',
  py: 'py',
  rust: 'rs',
  go: 'go',
  java: 'java',
  kotlin: 'kt',
  swift: 'swift',
  ruby: 'rb',
  php: 'php',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  csharp: 'cs',
  'c#': 'cs',
  shell: 'sh',
  bash: 'sh',
  sh: 'sh',
  powershell: 'ps1',
  sql: 'sql',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  css: 'css',
  scss: 'scss',
  html: 'html',
  xml: 'xml',
  markdown: 'md',
  md: 'md',
}

/** Remove every registration. Tests only. */
export function resetArtifactRenderersForTests(): void {
  registrations.clear()
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The registration for `type`, re-rendering when a renderer is registered later. */
export function useArtifactRenderer(type: string): ArtifactRendererRegistration | undefined {
  useSyncExternalStore(subscribe, () => snapshot, () => snapshot)
  return registrations.get(type)
}
