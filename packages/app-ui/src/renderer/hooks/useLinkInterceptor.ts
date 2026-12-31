/**
 * useLinkInterceptor - Centralized hook for intercepting file/URL open requests.
 *
 * Replaces the old handleOpenFile/handleOpenUrl in App.tsx that always opened externally.
 * Now classifies file types and decides whether to show an in-app preview overlay
 * or fall back to opening in the default external application.
 *
 * Architecture:
 *   Markdown click → PlatformContext → App.tsx → useLinkInterceptor
 *     ├── file-link click (menu on)? → fileLinkMenu (FileLinkActionMenu in App.tsx);
 *     │                                with ⌥ held → electronAPI.openFile
 *     ├── canPreview? → set previewState (renders overlay in App.tsx)
 *     └── can't preview? → electronAPI.openFile (opens externally)
 *
 * Uses refs for options to keep returned callbacks referentially stable,
 * preventing unnecessary re-renders of consumers (AppShellContext, PlatformProvider).
 */

import { useState, useCallback, useRef, useEffect } from 'react'
import { classifyFile, classifyDeliverable, getLanguageFromPath, type FileLinkClick, type FilePreviewType } from '@nexgile/ui'
import { fileTooLargeOf, type FileTooLargeDetail } from '@nexgile/shared/protocol'
import { jsonAsText } from '@/lib/json-as-text'
import { routeFileOpen, type FileLinkMenuState } from '@/components/app-shell/file-link-menu'
import { useTranslation } from 'react-i18next'

// ── Preview state types ────────────────────────────────────────────────────────
// Each variant carries the data needed to render its specific overlay.
// For text-based files (code, markdown, json, text), content starts as null
// while the file is being read, then gets populated.

interface ImagePreview {
  type: 'image'
  filePath: string
  items?: { src: string; label?: string }[]
  initialIndex?: number
}

interface PDFPreview {
  type: 'pdf'
  filePath: string
}

/** A 3D model (SHW-8): the viewer reads it by itself */
interface ModelPreview {
  type: 'model'
  filePath: string
}

/** The lines a preview opens at. */
interface PreviewLines {
  line?: number
  endLine?: number
}

interface CodePreview extends PreviewLines {
  type: 'code'
  filePath: string
  content: string | null
  language: string
  /** The line the link pointed at, shown in the middle of the view */
  line?: number
  error?: string
  /** WEB-09: the web host did not read the file because one answer cannot carry it */
  tooLarge?: FileTooLargeDetail | null
}

interface MarkdownPreview {
  type: 'markdown'
  filePath: string
  content: string | null
  error?: string
  /** WEB-09: the web host did not read the file because one answer cannot carry it */
  tooLarge?: FileTooLargeDetail | null
}

interface JSONPreview {
  type: 'json'
  filePath: string
  content: string | null
  error?: string
  /** WEB-09: the web host did not read the file because one answer cannot carry it */
  tooLarge?: FileTooLargeDetail | null
}

interface TextPreview extends PreviewLines {
  type: 'text'
  filePath: string
  content: string | null
  /** The line the link pointed at, shown in the middle of the view */
  line?: number
  error?: string
  /** WEB-09: the web host did not read the file because one answer cannot carry it */
  tooLarge?: FileTooLargeDetail | null
}

/** A delivered page, rendered in a sandboxed frame with View source (ART-02 #235) */
interface DeliverableHtmlPreview {
  type: 'html'
  filePath: string
  content: string | null
  error?: string
  /** WEB-09: the web host did not read the file because one answer cannot carry it */
  tooLarge?: FileTooLargeDetail | null
}

/** A delivered Word, Excel or PowerPoint file, previewed read-only in the app (ART-02 #235) */
interface OfficePreview {
  type: 'office'
  filePath: string
}

export type FilePreviewState =
  | DeliverableHtmlPreview
  | OfficePreview
  | ImagePreview
  | PDFPreview
  | ModelPreview
  | CodePreview
  | MarkdownPreview
  | JSONPreview
  | TextPreview

// ── Hook options ───────────────────────────────────────────────────────────────
// Callbacks injected by App.tsx so the hook doesn't depend on window.electronAPI directly.

interface LinkInterceptorOptions {
  /** Open file in default external application (e.g., VS Code) */
  openFileExternal: (path: string) => Promise<void>
  /** Open URL in default browser */
  openUrl: (url: string) => Promise<void>
  /** Reveal file in system file manager */
  showInFolder: (path: string) => Promise<void>
  /** Read file as UTF-8 text (for code, markdown, json, text previews) */
  readFile: (path: string) => Promise<string>
  /** Read file as data URL (for image previews) */
  readFileDataUrl: (path: string) => Promise<string>
  /** Read file as binary (Uint8Array) for PDF previews via react-pdf */
  readFileBinary: (path: string) => Promise<Uint8Array>
  /**
   * Offer choices when a file link is clicked (FileLinkActionMenu); ⌥-click opens the file directly.
   * Off in the Web UI, which can't open or reveal local files, so links keep the direct behavior.
   */
  fileLinkMenu: boolean
}

// ── Hook return type ───────────────────────────────────────────────────────────

export interface OpenFileOptions {
  /**
   * 'deliverable': a file someone made for the person (a Library item, a thread report's
   * Delivered row) opens the way they read it: an .html page rendered, a .docx/.xlsx/.pptx
   * previewed in the app (ART-02 #235). Chat and code links leave it out and open as before.
   */
  intent?: 'deliverable'
  /** The lines a link names (`src/main.rs:49-61`): a preview of code or text opens there. */
  line?: number
  endLine?: number
}

interface LinkInterceptorResult {
  /**
   * Replacement for App.tsx handleOpenFile — a file-link click opens the menu, anything else
   * classifies and routes. A direct open returns the preview's promise (docs links scroll after it).
   */
  handleOpenFile: (path: string, click?: FileLinkClick) => void | Promise<void>
  /** Open one message's image attachments as a gallery. */
  handleOpenImages: (items: NonNullable<ImagePreview['items']>, initialIndex: number) => void
  /** Replacement for App.tsx handleOpenUrl — always opens externally */
  handleOpenUrl: (url: string) => void
  /** Open file directly in external app, bypassing classification/preview */
  openFileExternal: (path: string) => void
  /** Preview the file in-app when its type has a preview, else open it externally (no menu) */
  previewFile: (path: string, options?: OpenFileOptions) => Promise<void>
  /** Reveal a file in the system file manager */
  showInFolder: (path: string) => void
  /** The open file-link menu, drives FileLinkActionMenu in App.tsx */
  fileLinkMenu: FileLinkMenuState | null
  /** Close the file-link menu */
  closeFileLinkMenu: () => void
  /** Current preview state, drives which overlay renders in App.tsx */
  previewState: FilePreviewState | null
  /** Close the preview overlay */
  closePreview: () => void
  /** Open the currently previewed file in external app */
  openCurrentExternal: () => void
  /** Reveal the currently previewed file in system file manager */
  revealCurrentInFinder: () => void
  /** Read file as data URL — passed to image overlays as their loader */
  readFileDataUrl: (path: string) => Promise<string>
  /** Read file as binary — passed to PDF overlays for react-pdf */
  readFileBinary: (path: string) => Promise<Uint8Array>
}

// ── Hook implementation ────────────────────────────────────────────────────────

export function useLinkInterceptor(options: LinkInterceptorOptions): LinkInterceptorResult {
  const { t } = useTranslation()
  const [previewState, setPreviewState] = useState<FilePreviewState | null>(null)
  const [fileLinkMenu, setFileLinkMenu] = useState<FileLinkMenuState | null>(null)

  // Use refs for options so callbacks remain referentially stable.
  // Without this, every render creates a new options object → new callbacks → cascading
  // re-renders of AppShellContext and PlatformProvider consumers.
  const optionsRef = useRef(options)
  useEffect(() => { optionsRef.current = options }, [options])

  // Also track previewState in a ref for the openCurrentExternal/revealCurrentInFinder
  // callbacks, so they don't need previewState in their dependency array.
  const previewStateRef = useRef(previewState)
  useEffect(() => { previewStateRef.current = previewState }, [previewState])

  /**
   * Direct open, no menu: classifies the file by extension, then either opens
   * a preview overlay or falls back to opening externally.
   *
   * For text-based files (code, markdown, json, text), reads the content BEFORE
   * showing the overlay — local filesystem reads are near-instant, so no loading
   * state is needed. This avoids null-content issues in overlay components
   * (e.g., @uiw/react-json-view crashes on null value).
   */
  const previewFile = useCallback(async (path: string, options?: OpenFileOptions) => {
    const deliverable = classifyDeliverable(path)
    // An Office file previews in the app wherever it opens: chat links, file rows, cards (ART-44 #277)
    if (deliverable === 'office') {
      setPreviewState({ type: 'office', filePath: path })
      return
    }
    if (options?.intent === 'deliverable') {
      const kind = deliverable
      if (kind === 'html') {
        try {
          const content = await optionsRef.current.readFile(path)
          setPreviewState({ type: 'html', filePath: path, content })
        } catch (err) {
          setPreviewState({ type: 'html', filePath: path, content: null, error: err instanceof Error ? err.message : t('appNotices.failedToReadFile'), tooLarge: fileTooLargeOf(err) })
        }
        return
      }
    }

    const classification = classifyFile(path)

    if (!classification.canPreview || !classification.type) {
      // No preview available — open in default external app
      optionsRef.current.openFileExternal(path)
      return
    }

    const type = classification.type

    // For image/pdf/model: set state immediately — the overlay handles its own async loading
    if (type === 'image' || type === 'pdf' || type === 'model') {
      setPreviewState({ type, filePath: path })
      return
    }

    // For text-based files: read content first, then show overlay with content ready.
    // Local filesystem reads are near-instant — no loading state needed.
    try {
      const content = await optionsRef.current.readFile(path)
      const asText = type === 'json' ? jsonAsText(content, options?.line) : null
      const state = buildInitialTextState(asText === null ? type : 'code', path)
      const lines = options?.line ? { line: options.line, ...(options.endLine ? { endLine: options.endLine } : {}) } : {}
      setPreviewState({ ...state, ...lines, content: asText ?? content } as FilePreviewState)
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : t('appNotices.failedToReadFile')
      const state = buildInitialTextState(type, path)
      setPreviewState({ ...state, content: '', error: errorMsg, tooLarge: fileTooLargeOf(err) } as FilePreviewState)
    }
  }, []) // Stable: uses optionsRef

  const handleOpenImages = useCallback((items: NonNullable<ImagePreview['items']>, initialIndex: number) => {
    if (items.length === 0) return
    const index = Math.max(0, Math.min(initialIndex, items.length - 1))
    setPreviewState({ type: 'image', filePath: items[index]!.src, items, initialIndex: index })
  }, [])

  /**
   * Main entry point for file opens. A click on a file link (`click` set) opens the file-link
   * menu next to the link, or with ⌥ held opens the file in its default app. Every other caller
   * (session files, attachments, folders, docs links) and the Web UI get the direct open.
   */
  const handleOpenFile = useCallback((path: string, click?: FileLinkClick): void | Promise<void> => {
    const route = routeFileOpen(click, optionsRef.current.fileLinkMenu)
    if (route.kind === 'menu') {
      setFileLinkMenu({ path, anchor: route.anchor, ...(click?.line ? { line: click.line } : {}), ...(click?.endLine ? { endLine: click.endLine } : {}) })
    } else if (route.kind === 'external') {
      optionsRef.current.openFileExternal(path)
    } else {
      return previewFile(path, click)
    }
  }, [previewFile]) // Stable: previewFile is

  const closeFileLinkMenu = useCallback(() => {
    setFileLinkMenu(null)
  }, [])

  /** Open file directly in external app, bypassing classification/preview.
   * Used by overlay header badges — when already viewing a file, "Open" should launch the editor. */
  const openFileExternal = useCallback((path: string) => {
    optionsRef.current.openFileExternal(path)
  }, []) // Stable: uses optionsRef

  const showInFolder = useCallback((path: string) => {
    optionsRef.current.showInFolder(path)
  }, []) // Stable: uses optionsRef

  /** URLs always open externally — no in-app browser for security */
  const handleOpenUrl = useCallback((url: string) => {
    optionsRef.current.openUrl(url)
  }, []) // Stable: uses optionsRef

  const closePreview = useCallback(() => {
    setPreviewState(null)
  }, [])

  /** Open the currently previewed file in external app (from overlay header) */
  const openCurrentExternal = useCallback(() => {
    const state = previewStateRef.current
    if (state) {
      optionsRef.current.openFileExternal(state.filePath)
    }
  }, []) // Stable: uses refs

  /** Reveal the currently previewed file in system file manager (from overlay header) */
  const revealCurrentInFinder = useCallback(() => {
    const state = previewStateRef.current
    if (state) {
      optionsRef.current.showInFolder(state.filePath)
    }
  }, []) // Stable: uses refs

  /** Stable reference to readFileDataUrl for overlay components */
  const readFileDataUrl = useCallback((path: string) => {
    return optionsRef.current.readFileDataUrl(path)
  }, []) // Stable: uses optionsRef

  /** Stable reference to readFileBinary for PDF overlay */
  const readFileBinary = useCallback((path: string) => {
    return optionsRef.current.readFileBinary(path)
  }, []) // Stable: uses optionsRef

  return {
    handleOpenFile,
    handleOpenImages,
    handleOpenUrl,
    openFileExternal,
    previewFile,
    showInFolder,
    fileLinkMenu,
    closeFileLinkMenu,
    previewState,
    closePreview,
    openCurrentExternal,
    revealCurrentInFinder,
    readFileDataUrl,
    readFileBinary,
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────────

/**
 * Build the initial preview state for text-based file types.
 * Content is null initially (loading), and gets populated after async read.
 */
function buildInitialTextState(type: FilePreviewType, path: string): FilePreviewState {
  switch (type) {
    case 'code':
      return { type: 'code', filePath: path, content: null, language: getLanguageFromPath(path) }
    case 'markdown':
      return { type: 'markdown', filePath: path, content: null }
    case 'json':
      return { type: 'json', filePath: path, content: null }
    case 'text':
      return { type: 'text', filePath: path, content: null }
    default:
      // Should never happen — image/pdf/model are handled before this function is called
      return { type: 'text', filePath: path, content: null }
  }
}
