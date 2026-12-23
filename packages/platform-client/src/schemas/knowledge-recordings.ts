/**
 * DRD-14: recorded meetings. A recording (audio, or a video whose pictures nobody looks at) is written down by speech
 * models on our own servers, and its transcript takes its place: the same version of the file is then Markdown, with the
 * time and the speaker of every turn. The recording itself is deleted, unless the organisation chose to keep it.
 *
 * Off until an operator turns it on (`specs.knowledge_recordings`); 415 `unsupported_media_type` until then. A person who
 * uploads one says that everyone in it agreed (`recordingAgreed`), and the audit log keeps who said so.
 */
import { z } from 'zod'
import { Id, noBidiControls, Timestamp } from './common.ts'

export const KNOWLEDGE_RECORDING_CONTENT_TYPES = ['audio/mpeg', 'audio/mp4', 'audio/wav', 'video/mp4'] as const
export type KnowledgeRecordingContentType = (typeof KNOWLEDGE_RECORDING_CONTENT_TYPES)[number]

/** The type of a recording by the end of its name. */
export const KNOWLEDGE_RECORDING_EXTENSIONS: Readonly<Record<string, KnowledgeRecordingContentType>> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4' }

export const isKnowledgeRecordingType = (contentType: string): contentType is KnowledgeRecordingContentType => (KNOWLEDGE_RECORDING_CONTENT_TYPES as readonly string[]).includes(contentType)

/** Why a recording has no transcript, besides the reasons of every file: nobody speaks in it (or a video has no sound), it is too long, or it was deleted before it was written down. */
export const KNOWLEDGE_RECORDING_REASONS = ['no_speech', 'too_long', 'recording_deleted'] as const
export type KnowledgeRecordingReason = (typeof KNOWLEDGE_RECORDING_REASONS)[number]

/** A recording that is not written down after so many days, because it failed or nobody could, is deleted. */
export const KNOWLEDGE_RECORDING_WAIT_DAYS = 7
/** Recordings of one organisation that may wait to be written down (422 `limit_reached`). */
export const KNOWLEDGE_RECORDINGS_WAITING_MAX = 20

/** What is known of the recording that the file's current version is, or that its text was written down from. */
export const KnowledgeFileRecording = z.strictObject({
  /** `waiting`: it is not written down yet; `written`: the text of the version is its transcript. */
  state: z.enum(['waiting', 'written']),
  /** Its length; null until somebody listened to its beginning. */
  seconds: z.number().min(0).nullable(),
  /** So much of it is written down. */
  doneSeconds: z.number().min(0),
  /** Whether the recording itself is still stored. */
  isKept: z.boolean(),
  /** Who said that everyone in it agreed; null once that person's account is deleted. */
  agreedBy: Id.nullable(),
  agreedAt: Timestamp,
})
export type KnowledgeFileRecording = z.infer<typeof KnowledgeFileRecording>

export const KNOWLEDGE_SPEAKER_NAME_MAX_CHARS = 80
export const KNOWLEDGE_SPEAKERS_MAX = 100

/** Whether a person can be called so: a letter or a digit, and nothing that turns the direction of the text. */
export const isSpeakerName = (value: string): boolean => /[\p{L}\p{N}]/u.test(value) && noBidiControls(value)

const SpeakerLabel = z.string().min(1).max(KNOWLEDGE_SPEAKER_NAME_MAX_CHARS)

/** The speakers of a transcript, in the order in which they first speak. */
export const KnowledgeSpeakers = z.strictObject({
  version: z.number().int().min(1),
  speakers: z
    .array(
      z.strictObject({
        label: SpeakerLabel,
        turns: z.number().int().min(1),
        /** When they speak first, such as `00:01:15`. */
        at: z.string().max(12),
        /** The beginning of one thing they say, to know them by. */
        example: z.string().max(200),
      }),
    )
    .max(KNOWLEDGE_SPEAKERS_MAX),
})
export type KnowledgeSpeakers = z.infer<typeof KnowledgeSpeakers>

/** Names for speakers: a new version of the text has them. Two speakers with one name become one. 409 `conflict` (`changed`) when `version` is not the current one any more. */
export const KnowledgeSpeakersBody = z.strictObject({
  version: z.number().int().min(1),
  names: z
    .array(
      z.strictObject({
        label: SpeakerLabel,
        name: z
          .string()
          .trim()
          .min(1)
          .max(KNOWLEDGE_SPEAKER_NAME_MAX_CHARS)
          .refine(isSpeakerName, { message: 'must have a letter or a digit, and no bidirectional control characters' }),
      }),
    )
    .min(1)
    .max(KNOWLEDGE_SPEAKERS_MAX),
})
export type KnowledgeSpeakersBody = z.infer<typeof KnowledgeSpeakersBody>
