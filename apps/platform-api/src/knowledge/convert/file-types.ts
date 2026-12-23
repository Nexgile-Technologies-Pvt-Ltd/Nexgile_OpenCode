/** Types that go another way through the converter (DRD-11), without the parsers that read them. */
import { KNOWLEDGE_MESSAGE_CONTENT_TYPES, KNOWLEDGE_OLD_OFFICE_CONTENT_TYPES, KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES, type KnowledgeMessageContentType, type KnowledgeOldOfficeContentType, type KnowledgeTranscriptContentType } from '@nexgile/platform-client/schemas/specs-knowledge'

/** LibreOffice's program, looked for in PATH. */
export const OFFICE_COMMAND = 'soffice'

/** Whether LibreOffice makes a file of today's format of it first (`old-office.ts`). */
export const isOldOfficeType = (contentType: string): contentType is KnowledgeOldOfficeContentType => (KNOWLEDGE_OLD_OFFICE_CONTENT_TYPES as readonly string[]).includes(contentType)

/** Whether it is a saved email (`message.ts`). */
export const isMessageType = (contentType: string): contentType is KnowledgeMessageContentType => (KNOWLEDGE_MESSAGE_CONTENT_TYPES as readonly string[]).includes(contentType)

/** Whether it is a transcript of a meeting (`transcript.ts`, DRD-14). */
export const isTranscriptType = (contentType: string): contentType is KnowledgeTranscriptContentType => (KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES as readonly string[]).includes(contentType)
