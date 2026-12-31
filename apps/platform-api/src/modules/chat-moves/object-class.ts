/**
 * PLT-17's class of the file with which a chat moves (CLI-5): it holds a person's chat and code, so nobody can download it. It comes and goes
 * within minutes: deleted as soon as the chat is there, at the latest after a day.
 */
import { CHAT_MOVE_LIMITS, CHAT_MOVE_PART_TYPE } from '@nexgile/platform-client'
import type { ObjectClassSpec } from '../storage/classes.ts'

export const CHAT_MOVE_CLASS = 'chat_move'

export const CHAT_MOVE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'CLI-5',
  maxBytes: CHAT_MOVE_LIMITS.bytes,
  contentTypes: [CHAT_MOVE_PART_TYPE],
  uploadedBy: 'server',
  retentionDays: 1,
  countsTowardQuota: false,
  canRead: async () => false,
}
