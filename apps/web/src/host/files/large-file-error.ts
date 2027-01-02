/**
 * What a large file is on its way to or from the workspace, and why it did not make it (WEB-14, SHW-8): the failures that the page has
 * words for (`transfer-notices.ts`), made out of what the platform, the storage and the runner answer.
 */
import { isPlatformApiError, WORKSPACE_DOWNLOAD_MAX_BYTES, WORKSPACE_UPLOAD_MAX_BYTES } from '@nexgile/platform-client'
import { isForbiddenRole } from '@/lib/feature-disabled'
import { SignedPutError } from './signed-request'

/** The phases an upload reports (the notice's words). */
export type UploadPhase = 'hashing' | 'uploading' | 'checking' | 'importing'

/**
 * Why a large file did not make it, as the person is told:
 * - `too_large`: over the limit (`limit` in bytes), refused before the first byte;
 * - `busy`: too many transfers at once (the platform's 429 with `retryAfterSeconds`, or the runner's queue);
 * - `storage_unavailable`: storage or the platform could not take it now (503, or the PUT got no answer);
 * - `disabled`: uploads are switched off (OPS-16's `cloud.uploads`);
 * - `out_of_space`: the workspace's disk is full (the runner's `DISK_FULL`);
 * - `rejected`: the stored copy is not the file (storage's check or the runner's hash);
 * - `stopped`: the workspace is not running;
 * - `cancelled`: the person cancelled it;
 * - `forbidden`: the person may not add files here, or not any more;
 * - `folder_gone`, `folder_closed`, `bad_name`: the folder is not there any more, takes no files, or the name is not one (SHW-8);
 * - `failed`: anything else.
 */
export type LargeFileFailure = 'too_large' | 'busy' | 'storage_unavailable' | 'disabled' | 'out_of_space' | 'rejected' | 'stopped' | 'cancelled' | 'forbidden' | 'folder_gone' | 'folder_closed' | 'bad_name' | 'failed'

export class LargeFileError extends Error {
  constructor(
    readonly reason: LargeFileFailure,
    message: string,
    readonly detail: {
      /** The platform's request id (for support) */
      requestId?: string
      /** The transfer, once created (support follows it by this id too) */
      transferId?: string
      retryAfterSeconds?: number
      /** The limit a too-large file broke */
      limit?: number
      /** The platform's or the runner's error code */
      code?: string
      /** Where it failed */
      phase?: UploadPhase | 'export' | 'link' | 'read'
    } = {},
  ) {
    super(message)
    this.name = 'LargeFileError'
  }

  /** The code a breadcrumb notes: the platform's or the runner's, else the reason */
  get code(): string {
    return this.detail.code ?? this.reason
  }
}

/** The organisation and the platform's id of the workspace the page shows (WEB-05's connection). */
export interface PlatformWorkspace {
  orgId: string
  workspaceId: string
}

/** A media type the create route takes: the browser's `File.type` without parameters, else octet-stream. */
export function transferContentType(type: string | undefined): string {
  const bare = String(type ?? '').split(';')[0]!.trim().toLowerCase()
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(bare) ? bare : 'application/octet-stream'
}

/** The name the create route takes: at most 255 characters (the end, which has the extension). */
export function transferFileName(name: string): string {
  const trimmed = String(name ?? '').trim()
  if (!trimmed) return 'upload'
  return trimmed.length > 255 ? trimmed.slice(-255) : trimmed
}

/** The runner error's code and `data.reason`. */
function rpcFailure(error: unknown): { code?: string; reason?: string } {
  const e = error as { code?: unknown; data?: { reason?: unknown } } | null
  return {
    code: typeof e?.code === 'string' ? e.code : undefined,
    reason: typeof e?.data?.reason === 'string' ? e.data.reason : undefined,
  }
}

function isAbort(error: unknown, signal: AbortSignal | undefined): boolean {
  if (signal?.aborted) return true
  return (error as { name?: unknown } | null)?.name === 'AbortError'
}

/** Maps any failure of a step to what the person is told. */
export function largeFileFailure(error: unknown, phase: NonNullable<LargeFileError['detail']['phase']>, signal?: AbortSignal): LargeFileError {
  if (error instanceof LargeFileError) return error
  const message = error instanceof Error ? error.message : String(error)
  if (isAbort(error, signal)) return new LargeFileError('cancelled', 'Cancelled', { phase })
  if (isPlatformApiError(error)) {
    const detail = { requestId: error.requestId, code: error.code, phase }
    switch (error.code) {
      case 'rate_limited':
        return new LargeFileError('busy', message, { ...detail, retryAfterSeconds: error.retryAfterSeconds })
      case 'unavailable':
      case 'internal':
      case 'network':
      case 'timeout':
        return new LargeFileError('storage_unavailable', message, detail)
      case 'feature_disabled':
        return new LargeFileError('disabled', message, detail)
      case 'forbidden':
      // Somebody who is not in the workspace any more is told that it is not there
      case 'not_found':
        return new LargeFileError('forbidden', message, detail)
      case 'payload_too_large': {
        const max = (error.details as { maxBytes?: unknown } | undefined)?.maxBytes
        return new LargeFileError('too_large', message, { ...detail, limit: typeof max === 'number' ? max : WORKSPACE_UPLOAD_MAX_BYTES })
      }
      case 'conflict':
        return new LargeFileError(error.reason === 'workspace_not_running' ? 'stopped' : 'failed', message, { ...detail, code: error.reason ?? error.code })
      default:
        return new LargeFileError('failed', message, detail)
    }
  }
  if (error instanceof SignedPutError) {
    return new LargeFileError(error.status === 0 || error.status >= 500 ? 'storage_unavailable' : 'failed', message, { code: `storage_${error.status}`, phase })
  }
  const { code, reason } = rpcFailure(error)
  if (isForbiddenRole(error)) return new LargeFileError('forbidden', message, { code, phase })
  if (reason === 'bad_folder') return new LargeFileError('folder_gone', message, { code: reason, phase })
  if (reason === 'closed_folder') return new LargeFileError('folder_closed', message, { code: reason, phase })
  if (reason === 'bad_name' || reason === 'too_many_names') return new LargeFileError('bad_name', message, { code: reason, phase })
  if (code === 'DISK_FULL' || reason === 'disk_full') return new LargeFileError('out_of_space', message, { code, phase })
  if (code === 'TRANSFER_VERIFICATION_FAILED' || reason === 'checksum_mismatch') return new LargeFileError('rejected', message, { code, phase })
  if (reason === 'folder_too_large' || reason === 'too_many_files') return new LargeFileError('too_large', message, { code: reason, phase, limit: WORKSPACE_DOWNLOAD_MAX_BYTES })
  if (code === 'TRANSFER_TOO_LARGE') return new LargeFileError('too_large', message, { code, phase, limit: phase === 'export' ? WORKSPACE_DOWNLOAD_MAX_BYTES : WORKSPACE_UPLOAD_MAX_BYTES })
  if (reason === 'busy' || reason === 'rate_limited') return new LargeFileError('busy', message, { code: reason, phase })
  if (reason === 'platform_unavailable') return new LargeFileError('storage_unavailable', message, { code: reason, phase })
  return new LargeFileError('failed', message, { code: reason ?? code, phase })
}

