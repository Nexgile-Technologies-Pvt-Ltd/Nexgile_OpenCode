/** What a file is before it is added to a place of knowledge, and why one cannot be. How files are sent is in `adding/line.ts`. */
import type { PlatformClient } from '@nexgile/platform-client'
import type { PutOptions, UploadFile } from '../../host/files/signed-request'

/** Why a picked file is refused before anything is sent. */
export type KnowledgePickReason = 'type' | 'empty' | 'name' | 'count' | 'imageSize'

/** The words for a pick refused before anything is sent. */
export const PICK_KEYS: Record<KnowledgePickReason, string> = {
  type: 'specs.knowledge.pick.type',
  empty: 'specs.knowledge.pick.empty',
  name: 'specs.knowledge.pick.name',
  count: 'specs.knowledge.pick.count',
  imageSize: 'specs.knowledge.pick.imageSize',
}

export interface KnowledgeUploadDeps {
  client: Pick<PlatformClient, 'call'>
  hash?: (file: UploadFile) => Promise<string>
  put?: (url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions) => Promise<void>
  newKey?: () => string
}

export interface PickedFile extends UploadFile {
  name: string
  type: string
}

/** What is being done with the files, and the percent of their bytes that is sent. */
export type KnowledgeUploadProgress = { phase: 'hashing' | 'uploading'; percent: number }

export const bytesOf = (files: readonly Pick<UploadFile, 'size'>[]): number => files.reduce((sum, file) => sum + file.size, 0)
