import { createIdempotencyKey, type PlatformClient } from '@nexgile/platform-client'
import { xhrPut, type PutOptions, type UploadFile } from '../host/files/signed-request'

/** Knowledge and database imports reserve a version before sending its bytes. A lost PUT
 * response is ambiguous. Ask storage to verify it even then, so missing bytes trigger
 * onRejected and a successful transfer can still be indexed. Preserve the original error. */
export async function uploadVersion(
  deps: { client: Pick<PlatformClient, 'call'>; put?: (url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions) => Promise<void> },
  orgId: string,
  upload: { objectId: string; url: string; headers: Record<string, string> },
  file: UploadFile,
  options: PutOptions,
): Promise<void> {
  const { signal } = options
  // Let the platform client retry a lost completion response for the same object.
  const verify = () => deps.client.call('objects.complete', { params: { orgId, objectId: upload.objectId } }, { signal, idempotencyKey: createIdempotencyKey() })
  try {
    await (deps.put ?? xhrPut)(upload.url, upload.headers, file, options)
  } catch (error) {
    if (!signal?.aborted) await verify().catch(() => undefined)
    throw error
  }
  await verify()
}
