/** PLT-17's class of the pictures, files, films and creations of a shared chat (SHW-4). They go with the share, or when no message shows them any more. */
import { SHARED_CHAT_LIMITS } from '@nexgile/platform-client'
import { TRANSFER_CONTENT_TYPE } from '@nexgile/platform-client/internal'
import type { ObjectClassSpec } from '../../modules/storage/classes.ts'

export const SHARED_CHAT_FILE_CLASS = 'shared_chat_file'

export const SHARED_CHAT_FILE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'SHW-4',
  maxBytes: SHARED_CHAT_LIMITS.fileBytes,
  // what it is says the copy of the chat; nothing here is opened by its own address
  contentTypes: [TRANSFER_CONTENT_TYPE],
  uploadedBy: 'server',
  retentionDays: null,
  countsTowardQuota: true,
  partOfAnother: true,
  // `sharedChats.file` asks who may read the chat, which the object routes cannot
  canRead: async () => false,
}
