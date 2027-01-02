/**
 * PlatformContext - Abstraction layer for platform-specific actions
 *
 * This context allows UI components to work in both Electron and web environments.
 * Electron provides actual implementations, web viewer provides no-ops or alternatives.
 *
 * Pattern: Dependency injection via context
 * - Components call usePlatform() to get actions
 * - Actions are optional - components check before calling
 * - Web viewer can provide inline modals instead of new windows
 */

import { createContext, useContext, type ReactNode } from 'react'
import type { FileOpenHandler } from '../components/markdown/link-target'
import type { SendMessageKey } from '../lib/send-key'

export type ImageContextAction = 'open-tab' | 'add-to-chat' | 'copy' | 'reveal' | 'download'
export interface ImageContextSource {
  filePath?: string
  /** The file as it was given, where `filePath` is a smaller copy or a picture of it: this one is downloaded and shown in its folder */
  originalPath?: string
  src?: string
  name: string
}

/**
 * Platform-specific actions that components may need
 * All actions are optional - platforms only implement what they support
 */
export interface PlatformActions {
  /** The key that sends a message, from the person's settings; Enter where the host has none. */
  sendMessageKey?: SendMessageKey

  /** The name under which the browser keeps something of this chat or file; absent: the name itself. In the cloud the workspace comes before it. */
  placed?: (name: string) => string

  /**
   * Open a file (Electron: in-app preview, or the default app for types it can't preview).
   * A click on a file link also passes the click, so the host can offer choices next to the link.
   * Web: Could show file contents inline or provide download
   */
  onOpenFile?: FileOpenHandler

  /**
   * A .docx, .xlsx or .pptx drawn as one read-only HTML page with its size (ART-44 #277), for the
   * thumbnail on an Office file card. Electron converts it in the main process, cached by digest.
   */
  onPreviewOfficeFile?: (path: string) => Promise<
    | { ok: true; html: string; format: 'docx' | 'xlsx' | 'pptx'; parts: number; size: number }
    | { ok: false; code: string; message: string }
  >

  /** Open the images attached to one message, starting at the clicked image. */
  onOpenImages?: (items: { src: string; label?: string }[], initialIndex: number) => void

  /**
   * Open a file directly in the system editor, bypassing the link interceptor.
   * Used by overlay header badges — when already viewing a file, "Open" should
   * launch an external editor, not re-trigger the in-app preview.
   */
  onOpenFileExternal?: (path: string) => void

  /** Dock the loaded image beside the current chat. Returns false if no chat can host it. */
  onOpenImageInSidePanel?: (image: { filePath: string; dataUrl: string; title?: string }) => boolean

  /** Run an image menu action; false means the platform reported a failure. */
  onImageContextAction?: (action: ImageContextAction, image: ImageContextSource) => Promise<boolean>

  /**
   * Open a URL in the default browser (Electron: shell.openExternal)
   * Web: window.open or navigation
   */
  onOpenUrl?: (url: string, external?: boolean) => void

  /**
   * Open a code preview in a new window (Electron: opens Monaco window)
   * Web: Could show inline modal with syntax highlighting
   */
  onOpenCodePreview?: (sessionId: string, toolUseId: string) => void

  /**
   * Open a terminal output preview (Electron: opens terminal window)
   * Web: Could show inline modal with monospace output
   */
  onOpenTerminalPreview?: (sessionId: string, toolUseId: string) => void

  /**
   * Open a markdown preview window
   * Web: Could show fullscreen modal
   */
  onOpenMarkdownPreview?: (content: string) => void

  /**
   * Open a multi-file diff view
   * Web: Could show inline diff viewer
   */
  onOpenMultiFileDiff?: (sessionId: string, turnId: string) => void

  /**
   * Copy text to clipboard
   * Works in both environments via navigator.clipboard
   */
  onCopyToClipboard?: (text: string) => Promise<void>

  /**
   * Open turn details in a new window/modal
   */
  onOpenTurnDetails?: (sessionId: string, turnId: string) => void

  /**
   * Open activity details in a new window/modal
   */
  onOpenActivityDetails?: (sessionId: string, activityId: string) => void

  /**
   * Read a file's contents as UTF-8 string (Electron: fs.readFile via IPC)
   * Used by datatable/spreadsheet/html-preview blocks to load file-backed content
   */
  onReadFile?: (path: string) => Promise<string>

  /**
   * Read a file as data URL (Electron: fs.readFile via IPC + base64 encode)
   * Used by image-preview blocks and image overlays
   */
  onReadFileDataUrl?: (path: string) => Promise<string>

  /**
   * Read a file as binary Uint8Array (Electron: fs.readFile via IPC)
   * Used by PDF preview blocks that need raw binary data
   */
  onReadFileBinary?: (path: string) => Promise<Uint8Array>

  /**
   * Print a complete HTML document to a PDF where the person picks (slide decks, ART-33).
   * `cssPageSize`: the document's `@page` size and no margins, instead of A4.
   * Resolves null when the person cancels. Absent: the PDF export is not offered.
   */
  onSavePdf?: (options: { html: string; defaultFileName: string; title?: string; cssPageSize?: boolean }) => Promise<{ filePath: string } | null>

  /**
   * Reveal a file in the system file manager (Electron: shell.showItemInFolder)
   * Web: Not available (menu items hidden when undefined)
   */
  onRevealInFinder?: (path: string) => void

  /**
   * Platform-specific file manager name for display labels.
   * macOS → "Finder", Windows → "Explorer", Linux → "File Manager"
   * Defaults to "Finder" if not provided.
   */
  fileManagerName?: string

  /** The words for `onRevealInFinder` where "Reveal in <file manager>" is not what it does (in a browser it says the path) */
  revealLabel?: string

  /** The words for `onOpenFileExternal` where "Open" is not what it does (in a browser it downloads the file) */
  openFileLabel?: string

  /**
   * Show/hide macOS traffic light buttons (close/minimize/maximize).
   * Used to hide them when fullscreen overlays are open to prevent accidental clicks.
   * No-op on non-macOS platforms or in web viewer.
   */
  onSetTrafficLightsVisible?: (visible: boolean) => void

  /**
   * Say in a notice that something the person asked for did not work, where the control itself has
   * no room for a sentence (an export menu). Absent: the control's tooltip is all there is.
   */
  onNotifyError?: (message: string) => void
}

const PlatformContext = createContext<PlatformActions>({})

export interface PlatformProviderProps {
  children: ReactNode
  actions?: PlatformActions
}

/**
 * PlatformProvider - Wraps components with platform-specific actions
 *
 * Usage in Electron:
 * ```tsx
 * <PlatformProvider actions={{
 *   onOpenFile: (path) => window.electronAPI.openFile(path),
 *   onOpenUrl: (url) => window.electronAPI.openUrl(url),
 *   onCopyToClipboard: (text) => navigator.clipboard.writeText(text),
 * }}>
 *   <SessionViewer session={session} />
 * </PlatformProvider>
 * ```
 *
 * Usage in Web Viewer:
 * ```tsx
 * <PlatformProvider actions={{
 *   onOpenUrl: (url) => window.open(url, '_blank'),
 *   onCopyToClipboard: (text) => navigator.clipboard.writeText(text),
 *   // onOpenFile not provided - clicks do nothing or show inline
 * }}>
 *   <SessionViewer session={session} mode="readonly" />
 * </PlatformProvider>
 * ```
 */
export function PlatformProvider({ children, actions = {} }: PlatformProviderProps) {
  return (
    <PlatformContext.Provider value={actions}>
      {children}
    </PlatformContext.Provider>
  )
}

/**
 * usePlatform - Access platform-specific actions in components
 *
 * Components should check if actions exist before calling:
 * ```tsx
 * const { onOpenFile } = usePlatform()
 * const handleClick = () => onOpenFile?.(filePath)
 * ```
 *
 * Or provide fallback behavior:
 * ```tsx
 * const { onOpenCodePreview } = usePlatform()
 * const handleClick = () => {
 *   if (onOpenCodePreview) {
 *     onOpenCodePreview(sessionId, toolUseId)
 *   } else {
 *     setShowInlineModal(true)
 *   }
 * }
 * ```
 */
export function usePlatform(): PlatformActions {
  return useContext(PlatformContext)
}

export default PlatformContext
