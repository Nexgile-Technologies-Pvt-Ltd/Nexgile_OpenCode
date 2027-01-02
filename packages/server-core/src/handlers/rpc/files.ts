import { writeFile, unlink, mkdir, readdir, stat } from 'fs/promises'
import { basename, extname, isAbsolute, join, resolve, dirname, parse as parsePath } from 'path'
import { homedir } from 'os'
import { validatePathFormat } from '../../utils/path-validation'
import { randomUUID } from 'crypto'
import { RPC_CHANNELS, type FileAttachment, type DirectoryListingResult, type FileStat, type OpenFileDialogOptions } from '@nexgile/shared/protocol'
import type { StoredAttachment } from '@nexgile/core/types'
import { getFileType, getMimeType, readFileAttachment, validateImageForClaudeAPI, IMAGE_LIMITS } from '@nexgile/shared/utils'
import { getSessionAttachmentsPath, validateSessionId } from '@nexgile/shared/sessions'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getAgentIgnoreChecker } from '@nexgile/shared/ignore'
import { resizeImageForAPI, inspectImageBuffer } from '@nexgile/server-core/services'
import { sanitizeFilename, validateFilePath, getWorkspaceAllowedDirs } from '@nexgile/server-core/handlers'
import { readAllowedAttachment, readAllowedFile } from '../allowed-files'
import { findFiles } from '../../services/find-files'
import { filesInMail, isReadHere, textOfFile } from '../../services/office-markdown'
import { pictureAsShown, shownKindOf } from '../../services/shown-picture'
import { isHostEntry } from '../../services/explorer'
import { previewOfficeFile, OfficePreviewError } from '../../services/office-preview'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
// Previews open files from the workspace's session folders too (Windows QA run, F12)
import { getWorkbenchAllowedDirs } from './workbench'
import { requestClientOpenFileDialog } from '@nexgile/server-core/transport'
import { maxAttachmentBytes, runtimeMaxMessageBytes } from '@nexgile/shared/protocol'
import { readTextBytes } from '@nexgile/shared/utils/text-file'
import { cardAsRead, chatOfCard, keyIn } from '../../sessions/own-answers'
import { addFileToFolder, uploadedFile, writeWorkspaceUpload, type WorkspaceUploadInput } from './files-upload'

/** A picture, an Office file or an email that was uploaded in parts is read for the agent up to this size. A larger one it gets as a file. */
const READ_OF_AN_UPLOAD_MAX_BYTES = 100 * 1024 * 1024

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.file.EXISTS,
  RPC_CHANNELS.file.READ,
  RPC_CHANNELS.file.READ_DATA_URL,
  RPC_CHANNELS.file.READ_PREVIEW_DATA_URL,
  RPC_CHANNELS.file.READ_BINARY,
  RPC_CHANNELS.file.STAT,
  RPC_CHANNELS.file.OPEN_DIALOG,
  RPC_CHANNELS.file.READ_ATTACHMENT,
  RPC_CHANNELS.file.READ_USER_ATTACHMENT,
  RPC_CHANNELS.file.STORE_ATTACHMENT,
  RPC_CHANNELS.file.GENERATE_THUMBNAIL,
  RPC_CHANNELS.file.OFFICE_PREVIEW,
  RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE,
  RPC_CHANNELS.fs.SEARCH,
  RPC_CHANNELS.fs.LIST_DIRECTORY,
] as const

export function registerFilesHandlers(server: RpcServer, deps: HandlerDeps): void {
  // from the start of the app on: a chat that begins after this has no card without a signature
  keyIn()
  server.handle(RPC_CHANNELS.file.EXISTS, async (ctx, path: string) => {
    const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
    const safePath = await validateFilePath(path, getWorkbenchAllowedDirs(deps, workspaceId))
    try {
      return (await stat(safePath)).isFile()
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return false
      throw error
    }
  })
  // Read a file (with path validation to prevent traversal attacks)
  server.handle(RPC_CHANNELS.file.READ, async (ctx, path: string) => {
    try {
      const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
      const { path: safePath, bytes } = await readAllowedFile(path, getWorkbenchAllowedDirs(deps, workspaceId))
      // A source that is not UTF-8 is read in its own character set, as in the editor
      const text = readTextBytes(bytes)?.text ?? bytes.toString('utf-8')
      // The card of an answer: what the app did not write says nothing that only the app can know (USE-1)
      const chat = chatOfCard(safePath)
      return chat === null ? text : cardAsRead(text, () => deps.sessionManager.getSessions(workspaceId ?? undefined).find(({ id }) => id === chat)?.createdAt)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      // ENOENT is expected for optional config files (e.g. automations.json)
      if (error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
        deps.platform.logger.debug('readFile: file not found:', path)
      } else {
        deps.platform.logger.error('readFile error:', path, message)
      }
      throw new Error(`Failed to read file: ${message}`)
    }
  })

  // Read an image file as a data URL for in-app image preview overlays.
  // Returns data:{mime};base64,{content} — used by ImagePreviewOverlay and markdown image blocks.
  server.handle(RPC_CHANNELS.file.READ_DATA_URL, async (ctx, path: string) => {
    try {
      const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
      const { path: safePath, bytes: buffer } = await readAllowedFile(path, getWorkbenchAllowedDirs(deps, workspaceId))
      const ext = safePath.split('.').pop()?.toLowerCase() ?? ''

      // Map previewable image extensions to MIME types.
      // HEIC/HEIF/TIFF are intentionally excluded — no Chromium codec, opened externally instead.
      const mimeMap: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        gif: 'image/gif',
        webp: 'image/webp',
        svg: 'image/svg+xml',
        bmp: 'image/bmp',
        ico: 'image/x-icon',
        avif: 'image/avif',
      }
      const mime = mimeMap[ext] || 'application/octet-stream'
      const base64 = buffer.toString('base64')
      return `data:${mime};base64,${base64}`
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      deps.platform.logger.error('readFileDataUrl error:', message)
      throw new Error(`Failed to read file as data URL: ${message}`)
    }
  })

  // Read an image file as a small preview data URL for lightweight thumbnail rendering.
  // Returns a PNG data URL resized to fit within maxSize×maxSize.
  server.handle(RPC_CHANNELS.file.READ_PREVIEW_DATA_URL, async (ctx, path: string, maxSize = 64) => {
    try {
      const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
      const safePath = await validateFilePath(path, getWorkbenchAllowedDirs(deps, workspaceId))
      const size = Number.isFinite(maxSize) ? Math.max(16, Math.min(256, Math.floor(maxSize))) : 64
      const preview = await deps.platform.imageProcessor.process(safePath, {
        resize: { width: size, height: size },
        fit: 'inside',
        format: 'png',
      })
      return `data:image/png;base64,${preview.toString('base64')}`
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      deps.platform.logger.error('readFilePreviewDataUrl error:', message)
      throw new Error(`Failed to read file preview: ${message}`)
    }
  })

  // Read a file as raw binary (Uint8Array) for react-pdf.
  // The WS transport codec preserves Uint8Array payloads over JSON envelopes.
  server.handle(RPC_CHANNELS.file.READ_BINARY, async (ctx, path: string) => {
    try {
      const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
      const { bytes } = await readAllowedFile(path, getWorkbenchAllowedDirs(deps, workspaceId))
      // Return as Uint8Array (serializes to ArrayBuffer over IPC)
      return new Uint8Array(bytes)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      deps.platform.logger.error('readFileBinary error:', message)
      throw new Error(`Failed to read file as binary: ${message}`)
    }
  })

  // A file's size, change time and kind (WEB-09): the browser asks before a read, so it never asks
  // for more than one message carries. The same path check as the reads; the real path is the one
  // looked at, so a link answers for what it points to.
  server.handle(RPC_CHANNELS.file.STAT, async (ctx, path: string): Promise<FileStat> => {
    const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
    const safePath = await validateFilePath(path, getWorkbenchAllowedDirs(deps, workspaceId))
    const found = await stat(safePath)
    const kind = found.isFile() ? 'file' : found.isDirectory() ? 'directory' : 'other'
    return { size: kind === 'file' ? found.size : 0, mtimeMs: Math.floor(found.mtimeMs), kind }
  })

  // A Word, Excel or PowerPoint file as one read-only HTML page for the in-app preview (ART-02 #235).
  // A file that can't be converted answers with its reason, so the preview shows its designed error
  // state with "Open in system app" rather than failing the call.
  server.handle(RPC_CHANNELS.file.OFFICE_PREVIEW, async (ctx, path: string) => {
    const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
    const safePath = await validateFilePath(path, getWorkbenchAllowedDirs(deps, workspaceId))
    try {
      const preview = await previewOfficeFile(safePath)
      return { ok: true as const, html: preview.html, format: preview.format, parts: preview.parts, size: preview.size }
    } catch (error) {
      const code = error instanceof OfficePreviewError ? error.code : 'unreadable'
      const message = error instanceof Error ? error.message : String(error)
      deps.platform.logger.warn('officePreview failed:', safePath, message)
      return { ok: false as const, code, message }
    }
  })

  // Open native file dialog for selecting files to attach (routed to client)
  // A project Library's pick says so (WEB-14): the web app then checks the Library's limits before
  // it uploads anything. Any other value is ignored.
  server.handle(RPC_CHANNELS.file.OPEN_DIALOG, async (ctx, options?: OpenFileDialogOptions) => {
    const purpose = options && typeof options === 'object' && options.purpose === 'library' ? 'library' as const : undefined
    const result = await requestClientOpenFileDialog(server, ctx.clientId, {
      properties: ['openFile', 'multiSelections'],
      // All files - the agent can figure out how to handle them. Only this one filter: on Windows
      // Electron preselects the first filter that isn't *.*, so any narrower one listed after it
      // (Images, Documents…) opened the picker on that one and hid every other file.
      filters: [{ name: 'All Files', extensions: ['*'] }],
      ...(purpose ? { purpose } : {}),
    })
    return result.canceled ? [] : result.filePaths
  })

  // A file the browser picked (WEB-02): written to the workspace's uploads folder, answered with
  // its path. Only into the caller's own workspace; at most what one message may carry (70% of the
  // limit, as attachments) until WEB-14 adds uploads over HTTP.
  const maxUploadBytes = maxAttachmentBytes(runtimeMaxMessageBytes())
  server.handle(RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE, async (ctx, workspaceId: string, file: WorkspaceUploadInput) => {
    const current = ctx.workspaceId ?? (typeof ctx.webContentsId === 'number' ? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId) : undefined)
    if (typeof workspaceId !== 'string' || !workspaceId) throw new Error('An upload needs its workspace')
    if (current && current !== workspaceId) throw new Error('Uploads go only to the workspace this window shows')
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    // SHW-8: into the folder of the workspace that the person chose in the Explorer
    const { path, bytes } = file?.folder !== undefined
      ? await addFileToFolder(file, { maxBytes: maxUploadBytes, allowedDirs: getWorkbenchAllowedDirs(deps, workspaceId) })
      : await writeWorkspaceUpload(workspace.rootPath, file, { maxBytes: maxUploadBytes })
    // The size rounded to 1 MB, never the name (WEB-02 observability)
    deps.platform.logger.info(`[uploadToWorkspace] wrote an upload of about ${Math.round(bytes / 1048576)} MB`)
    return { path }
  })

  // Read file and return as FileAttachment with Quick Look thumbnail
  server.handle(RPC_CHANNELS.file.READ_ATTACHMENT, async (ctx, path: string) => {
    try {
      const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
      // Use shared utility that handles file type detection, encoding, etc.
      const attachment = await readAllowedAttachment(path, getWorkspaceAllowedDirs(workspaceId))
      if (!attachment) return null

      // Generate thumbnail for image preview
      // Only works for image formats the processor supports — PDFs/Office files get icon fallback
      try {
        const thumbBuffer = await deps.platform.imageProcessor.process(attachment.path, {
          resize: { width: 200, height: 200 },
          format: 'png',
        })
        ;(attachment as { thumbnailBase64?: string }).thumbnailBase64 = thumbBuffer.toString('base64')
      } catch (thumbError) {
        // Thumbnail generation failed (non-image file or corrupt) — icon fallback
        deps.platform.logger.info('Thumbnail generation failed (using fallback):', thumbError instanceof Error ? thumbError.message : thumbError)
      }

      return attachment
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      deps.platform.logger.error('readFileAttachment error:', message)
      return null
    }
  })

  // Read a user-attached file (bypasses workspace-dir validation).
  // Used only by renderer draft hydration: the path was written to drafts.json by a
  // previous user-initiated OS-picker / Finder-drag attach, so the path implies consent.
  // NOT exposed to agent code — no equivalent MCP tool. Kept separate from readFileAttachment
  // on purpose to preserve the agent-facing read's narrow trust boundary.
  const USER_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024
  server.handle(RPC_CHANNELS.file.READ_USER_ATTACHMENT, async (ctx, path: string) => {
    try {
      if (!path || typeof path !== 'string' || !isAbsolute(path)) return null
      const info = await stat(path).catch(() => null)
      if (!info || !info.isFile()) return null
      const workspaceId = ctx.workspaceId ?? (ctx.webContentsId === null ? null : deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId))
      const root = workspaceId ? getWorkspaceByNameOrId(workspaceId)?.rootPath : undefined
      if (root && await uploadedFile(root, path)) {
        // Uploaded in parts: it lies here already, and may be too large for an answer
        const name = basename(path)
        return { type: getFileType(name), path, name, mimeType: getMimeType(name), size: info.size } satisfies FileAttachment
      }
      if (info.size > USER_ATTACHMENT_MAX_BYTES) {
        deps.platform.logger.warn(`[readUserAttachment] file exceeds ${USER_ATTACHMENT_MAX_BYTES} bytes, skipping: ${path}`)
        return null
      }
      const attachment = readFileAttachment(path)
      if (!attachment) return null
      try {
        const thumbBuffer = await deps.platform.imageProcessor.process(path, {
          resize: { width: 200, height: 200 },
          format: 'png',
        })
        ;(attachment as { thumbnailBase64?: string }).thumbnailBase64 = thumbBuffer.toString('base64')
      } catch {
        // Non-image or corrupt — icon fallback, same as readFileAttachment
      }
      return attachment
    } catch (error) {
      deps.platform.logger.error('readUserAttachment error:', error instanceof Error ? error.message : error)
      return null
    }
  })

  // Generate thumbnail from base64 data (for drag-drop files where we don't have a path)
  server.handle(RPC_CHANNELS.file.GENERATE_THUMBNAIL, async (_ctx, base64: string, _mimeType: string): Promise<string | null> => {
    try {
      const buffer = Buffer.from(base64, 'base64')
      const small = (picture: Buffer) => deps.platform.imageProcessor.process(picture, { resize: { width: 200, height: 200 }, format: 'png' })
      const thumbBuffer = await small(buffer).catch(async (error: unknown) => {
        const shown = await pictureAsShown(buffer)
        if (!shown) throw error
        return small(shown.bytes)
      })
      return thumbBuffer.toString('base64')
    } catch (error) {
      deps.platform.logger.info('generateThumbnail failed:', error instanceof Error ? error.message : error)
      return null
    }
  })

  // Store an attachment to disk and generate thumbnail/markdown conversion
  // This is the core of the persistent file attachment system
  server.handle(RPC_CHANNELS.file.STORE_ATTACHMENT, async (ctx, sessionId: string, attachment: FileAttachment): Promise<StoredAttachment> => {
    // Track files we've written for cleanup on error
    const filesToCleanup: string[] = []

    try {
      // Reject empty files early
      if (attachment.size === 0) {
        throw new Error('Cannot attach empty file')
      }

      // Get workspace slug from the calling window
      const workspaceId = ctx.workspaceId ?? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId!)
      if (!workspaceId) {
        throw new Error('Cannot determine workspace for attachment storage')
      }
      const workspace = getWorkspaceByNameOrId(workspaceId)
      if (!workspace) {
        throw new Error(`Workspace not found: ${workspaceId}`)
      }
      const workspaceRootPath = workspace.rootPath

      // SECURITY: Validate sessionId to prevent path traversal attacks
      // This must happen before using sessionId in any file path operations
      validateSessionId(sessionId)

      // Create attachments directory if it doesn't exist
      const attachmentsDir = getSessionAttachmentsPath(workspaceRootPath, sessionId)
      await mkdir(attachmentsDir, { recursive: true })

      // Generate unique ID for this attachment
      const id = randomUUID()
      const safeName = sanitizeFilename(attachment.name)
      let storedFileName = `${id}_${safeName}`
      let storedPath = join(attachmentsDir, storedFileName)

      // Track if image was resized (for return value)
      let wasResized = false
      let finalSize = attachment.size
      let resizedBase64: string | undefined
      // May change below: a picture that no model and no page shows becomes one that they do
      let finalMimeType = attachment.mimeType
      let finalType = attachment.type
      let originalPath: string | undefined
      let inside: string[] | undefined

      // One that is too large for a message was uploaded in parts before. It stays where it lies, and only what has to be read of it is read.
      const uploaded = attachment.base64 === undefined && attachment.text === undefined ? await uploadedFile(workspaceRootPath, attachment.path) : null
      const isRead = attachment.type === 'image' || attachment.type === 'office' || isReadHere(safeName)
      /** What is in the file, as it was given. */
      const given = attachment.base64 ? Buffer.from(attachment.base64, 'base64')
        : uploaded && isRead && uploaded.size <= READ_OF_AN_UPLOAD_MAX_BYTES ? (await readAllowedFile(uploaded.path, [workspaceRootPath])).bytes
          : null
      if (uploaded) {
        storedPath = uploaded.path
        finalSize = uploaded.size
        if (!given && finalType === 'image') finalType = 'unknown'
      }

      // 1. Save the file (with image validation and resizing)
      if (given) {
        // Images, PDFs, Office files
        let decoded = given
        // Validate decoded size matches expected (allow small variance for encoding overhead)
        if (!uploaded && Math.abs(decoded.length - attachment.size) > 100) {
          throw new Error(`Attachment corrupted: size mismatch (expected ${attachment.size}, got ${decoded.length})`)
        }

        const shown = attachment.type === 'image' ? await pictureAsShown(given) : null
        if (attachment.type === 'image' && !shown) {
          if (/^image\/(?:png|jpeg|gif|webp|hei[cf])$/.test(attachment.mimeType)) throw new Error('it is damaged, or not the kind of file its name says')
          // A picture that nothing here can show, such as the icons of macOS: the agent gets it as it gets any other file
          finalType = 'unknown'
          finalMimeType = 'application/octet-stream'
        }

        // For images: validate and resize if needed for Claude API compatibility
        if (shown) {
          // HEIC of a telephone, a scan in TIFF, a logo in SVG: every step from here on (resize, preview, upload) sees what a model takes
          decoded = shown.bytes
          finalMimeType = shown.mimeType

          const imageInspection = await inspectImageBuffer(decoded, deps.platform.imageProcessor)
          const imageSize = imageInspection.status === 'ok'
            ? { width: imageInspection.width, height: imageInspection.height }
            : null

          // Determine if we should resize
          let shouldResize = false
          let targetSize: { width: number; height: number } | undefined

          if (imageInspection.status === 'processor_unavailable') {
            deps.platform.logger.warn('Image processing unavailable while validating attachment:', imageInspection.error?.message ?? 'unknown error')
            if (decoded.length > IMAGE_LIMITS.MAX_SIZE) {
              throw new Error('Image processing is unavailable, so oversized images cannot be validated or resized automatically. Please attach a smaller image.')
            }
          } else if (imageInspection.status === 'invalid_image') {
            throw new Error(imageInspection.error?.message || 'Invalid or unsupported image file')
          } else {
            // Validate image for Claude API
            const validation = validateImageForClaudeAPI(decoded.length, imageSize!.width, imageSize!.height)

            // A photo that lies on its side is turned upright: the model is not told that it does
            shouldResize = (validation.needsResize ?? false) || (imageInspection.status === 'ok' && imageInspection.isTurned === true)
            targetSize = validation.suggestedSize

            if (!validation.valid && validation.errorCode === 'dimension_exceeded') {
              // Image exceeds 8000px limit - calculate resize to fit within limits
              const maxDim = IMAGE_LIMITS.MAX_DIMENSION
              const scale = Math.min(maxDim / imageSize!.width, maxDim / imageSize!.height)
              targetSize = {
                width: Math.floor(imageSize!.width * scale),
                height: Math.floor(imageSize!.height * scale),
              }
              shouldResize = true
              deps.platform.logger.info(`Image exceeds ${maxDim}px limit (${imageSize!.width}x${imageSize!.height}), will resize to ${targetSize.width}x${targetSize.height}`)
            } else if (!validation.valid && validation.errorCode === 'size_exceeded') {
              // File >5MB — try resize+compress instead of rejecting
              shouldResize = true
              deps.platform.logger.info(`Image exceeds 5MB (${(decoded.length / 1024 / 1024).toFixed(1)}MB), will attempt resize`)
            } else if (!validation.valid) {
              throw new Error(validation.error)
            }
          }

          // If resize is needed (either recommended or required), do it now
          if (shouldResize) {
            const isPhoto = finalMimeType === 'image/jpeg'

            if (targetSize) {
              // Dimension-exceeded: resize to specific target dimensions
              deps.platform.logger.info(`Resizing image from ${imageSize!.width}x${imageSize!.height} to ${targetSize.width}x${targetSize.height}`)
              try {
                decoded = await deps.platform.imageProcessor.process(decoded, {
                  resize: { width: targetSize.width, height: targetSize.height },
                  format: isPhoto ? 'jpeg' : 'png',
                  quality: isPhoto ? IMAGE_LIMITS.JPEG_QUALITY_HIGH : undefined,
                })
                wasResized = true
                finalSize = decoded.length

                // Re-validate final size after resize
                if (decoded.length > IMAGE_LIMITS.MAX_SIZE) {
                  decoded = await deps.platform.imageProcessor.process(decoded, { format: 'jpeg', quality: IMAGE_LIMITS.JPEG_QUALITY_FALLBACK })
                  finalSize = decoded.length
                  if (decoded.length > IMAGE_LIMITS.MAX_SIZE) {
                    throw new Error(`Image still too large after resize (${(decoded.length / 1024 / 1024).toFixed(1)}MB). Please use a smaller image.`)
                  }
                }
              } catch (resizeError) {
                deps.platform.logger.error('Image resize failed:', resizeError)
                const reason = resizeError instanceof Error ? resizeError.message : String(resizeError)
                throw new Error(`Image too large (${imageSize!.width}x${imageSize!.height}) and automatic resize failed: ${reason}. Please manually resize it before attaching.`)
              }
            } else {
              // Size-exceeded or optimal resize — use shared utility for full pipeline
              const result = await resizeImageForAPI(decoded, { isPhoto })
              if (!result) {
                throw new Error(`Image too large (${(decoded.length / 1024 / 1024).toFixed(1)}MB) and could not be compressed enough. Please use a smaller image.`)
              }
              decoded = result.buffer
              wasResized = true
              finalSize = decoded.length
            }

            deps.platform.logger.info(`Image resized: ${attachment.size} -> ${finalSize} bytes (${Math.round((1 - finalSize / attachment.size) * 100)}% reduction)`)
          }
        }

        if (!decoded.equals(given)) {
          // What is shown says in its name what it is now, and the file lies beside it as it was given: the agent puts that one into the project
          finalMimeType = shownKindOf(decoded) ?? finalMimeType
          finalSize = decoded.length
          resizedBase64 = decoded.toString('base64')
          originalPath = uploaded?.path ?? join(attachmentsDir, `${id}_original_${safeName}`)
          const stem = safeName.replace(/\.[^.]+$/, '')
          const ending = getMimeType(safeName) === finalMimeType ? extname(safeName) : `.${finalMimeType === 'image/jpeg' ? 'jpg' : finalMimeType.slice('image/'.length)}`
          storedFileName = `${id}_${stem}${ending}`
          storedPath = join(attachmentsDir, storedFileName)
          if (!uploaded) {
            await writeFile(originalPath, given)
            filesToCleanup.push(originalPath)
          }
          for (const [at, page] of (shown?.morePages ?? []).entries()) {
            const pagePath = join(attachmentsDir, `${id}_${stem}-page-${at + 2}.png`)
            await writeFile(pagePath, page)
            filesToCleanup.push(pagePath)
            ;(inside ??= []).push(pagePath)
          }
        }
        if (storedPath !== uploaded?.path) {
          await writeFile(storedPath, decoded)
          filesToCleanup.push(storedPath)
        }
      } else if (attachment.text) {
        // Text files - save as UTF-8
        await writeFile(storedPath, attachment.text, 'utf-8')
        filesToCleanup.push(storedPath)
      } else if (!uploaded) {
        throw new Error('Attachment has no content (neither base64 nor text)')
      }

      // 2. Generate thumbnail (images only — PDFs/Office get icon fallback)
      let thumbnailPath: string | undefined
      let thumbnailBase64: string | undefined
      // Not `${id}_thumb.png`: that is where a picture called "thumb.png" is stored
      const thumbFileName = `${id}.thumb.png`
      const thumbPath = join(attachmentsDir, thumbFileName)
      try {
        const pngBuffer = await deps.platform.imageProcessor.process(storedPath, {
          resize: { width: 200, height: 200 },
          format: 'png',
        })
        await writeFile(thumbPath, pngBuffer)
        thumbnailPath = thumbPath
        thumbnailBase64 = pngBuffer.toString('base64')
        filesToCleanup.push(thumbPath)
      } catch (thumbError) {
        // Thumbnail generation failed (non-image or corrupt) — icon fallback
        deps.platform.logger.info('Thumbnail generation failed (using fallback):', thumbError instanceof Error ? thumbError.message : thumbError)
      }

      // 3. The text of what a model cannot read itself: Office files, emails, rich text, files of LibreOffice, drawings
      let markdownPath: string | undefined
      const bytes = given ?? (attachment.text === undefined ? null : Buffer.from(attachment.text))
      if (bytes && (attachment.type === 'office' || isReadHere(safeName))) {
        try {
          const markdown = await textOfFile(safeName, bytes)
          if (markdown !== null) {
            markdownPath = join(attachmentsDir, `${id}_${safeName}.md`)
            await writeFile(markdownPath, markdown, 'utf-8')
            filesToCleanup.push(markdownPath)
          } else {
            deps.platform.logger.info('No text found in an attached file, the agent gets it as it is:', extname(safeName))
          }
        } catch (convertError) {
          // The agent cannot read the file itself, so one without its text is not sent, and the person is told why
          deps.platform.logger.error('Reading the text of an attached file failed:', convertError instanceof Error ? convertError.message : String(convertError))
          throw convertError
        }
        if (markdownPath) {
          for (const [at, { name, bytes: attached }] of (await filesInMail(safeName, bytes)).entries()) {
            const path = join(attachmentsDir, `${id}_attached-${at + 1}_${sanitizeFilename(name)}`)
            await writeFile(path, attached)
            filesToCleanup.push(path)
            ;(inside ??= []).push(path)
          }
        }
      }

      // Return StoredAttachment metadata
      // Include wasResized flag so UI can show notification
      // Include resizedBase64 so renderer uses the resized/normalized image for Claude API
      return {
        id,
        type: finalType,
        name: attachment.name,
        mimeType: finalMimeType, // May differ from input (HEIC/HEIF normalized to JPEG)
        size: finalSize, // Use final size (may differ if resized)
        originalSize: wasResized ? attachment.size : undefined, // Track original if resized
        storedPath,
        originalPath,
        inside,
        thumbnailPath,
        thumbnailBase64,
        markdownPath,
        wasResized,
        resizedBase64, // Set when image was resized or format-normalized (HEIC→JPEG); used for Claude API
        holdsContent: true,
      }
    } catch (error) {
      // Clean up any files we've written before the error
      if (filesToCleanup.length > 0) {
        deps.platform.logger.info(`Cleaning up ${filesToCleanup.length} orphaned file(s) after storage error`)
        await Promise.all(filesToCleanup.map(f => unlink(f).catch(() => {})))
      }

      const message = error instanceof Error ? error.message : 'Unknown error'
      deps.platform.logger.error('storeAttachment error:', message)
      throw new Error(`Failed to store attachment: ${message}`)
    }
  })

  // Filesystem search for @ mention file selection.
  server.handle(RPC_CHANNELS.fs.SEARCH, async (_ctx, basePath: string, query: string) => {
    deps.platform.logger.info('[FS_SEARCH] called:', basePath, query)

    // Agent ignore files (E6-4): files the agent may not use are not offered for @ mentions.
    // The search folder is the session's working directory, i.e. the project root.
    let ignoreChecker: ReturnType<typeof getAgentIgnoreChecker> | null = null
    try {
      const checker = getAgentIgnoreChecker({ projectRoot: basePath })
      ignoreChecker = checker.hasRules ? checker : null
    } catch (err) {
      deps.platform.logger.warn('[FS_SEARCH] could not load agent ignore files:', err)
    }

    try {
      const results = await findFiles(basePath, query, (path, isDir) => ignoreChecker?.isIgnored(path, { isDir }) ?? false)
      deps.platform.logger.info('[FS_SEARCH] returning', results.length, 'results')
      return results
    } catch (err) {
      deps.platform.logger.error('[FS_SEARCH] error:', err)
      return []
    }
  })

  // List directories in a given path (for remote directory browsing).
  // Returns only directories (not files) — this is a folder picker.
  server.handle(RPC_CHANNELS.fs.LIST_DIRECTORY, async (_ctx, dirPath: string) => {
    // Resolve ~ to server's home directory (thin clients don't know the server's home)
    if (dirPath === '~' || dirPath.startsWith('~/')) {
      dirPath = dirPath === '~' ? homedir() : join(homedir(), dirPath.slice(2))
    }

    // Reject cross-platform and relative paths before resolve() can concatenate with cwd
    const pathCheck = validatePathFormat(dirPath)
    if (!pathCheck.valid) {
      throw new Error(pathCheck.reason!)
    }

    // Normalize (collapses .. segments, trailing slashes, etc.)
    const resolved = resolve(dirPath)

    // Read entries, filter to directories
    const raw = await readdir(resolved, { withFileTypes: true })

    const entries: Array<{ name: string; path: string; isSymlink: boolean }> = []
    for (const entry of raw) {
      if (isHostEntry(resolved, entry.name)) continue
      const fullPath = join(resolved, entry.name)
      const isSymlink = entry.isSymbolicLink()

      if (entry.isDirectory()) {
        entries.push({ name: entry.name, path: fullPath, isSymlink: false })
      } else if (isSymlink) {
        // Follow symlink — check if target is a directory
        try {
          const target = await stat(fullPath)
          if (target.isDirectory()) {
            entries.push({ name: entry.name, path: fullPath, isSymlink: true })
          }
        } catch {
          // Broken symlink — skip silently
        }
      }
    }

    // Sort alphabetically (case-insensitive), cap at 500
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    const totalEntries = entries.length
    const truncated = totalEntries > 500
    if (truncated) entries.length = 500

    // Compute parent path
    const parentPath = resolved === parsePath(resolved).root ? null : dirname(resolved)

    // Compute breadcrumbs server-side
    const breadcrumbs: Array<{ name: string; path: string }> = []
    let current = resolved
    while (true) {
      const parsed = parsePath(current)
      const name = parsed.base || parsed.root
      breadcrumbs.unshift({ name, path: current })
      if (current === parsed.root) break
      current = dirname(current)
    }

    return {
      currentPath: resolved,
      parentPath,
      breadcrumbs,
      platform: process.platform as DirectoryListingResult['platform'],
      truncated,
      totalEntries,
      entries,
    } satisfies DirectoryListingResult
  })
}
