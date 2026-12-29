/** The exit codes of the converter scripts (`ingest-worker.ts`, `recognise/worker.ts`). */
import type { KnowledgeLockedReason } from '@nexgile/platform-client/schemas/specs-knowledge'

/** The file could not be read (`convert_error`). */
export const CONVERT_ERROR_EXIT = 2
/** The values of this file cannot be hidden. */
export const CANNOT_HIDE_EXIT = 3
/** The text recognition engine or one of its languages is not installed: no fault of the file. */
export const ENGINE_MISSING_EXIT = 4
/** The file has no picture with the key that was asked for. */
export const NO_PICTURE_EXIT = 5
/** The disk for temporary files had no room for LibreOffice, so nothing is known about the file. `EX_TEMPFAIL` of the systems: try it later. */
export const NO_ROOM_EXIT = 75
/** The file is locked (DRD-13), and why. */
export const LOCKED_EXITS: Readonly<Record<KnowledgeLockedReason, number>> = { needs_password: 6, wrong_password: 7, rights_protected: 8 }
