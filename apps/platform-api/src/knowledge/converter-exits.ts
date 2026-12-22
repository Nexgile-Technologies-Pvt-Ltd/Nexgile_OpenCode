/** The exit codes of the converter scripts (`ingest-worker.ts`, `recognise/worker.ts`). */

/** The file could not be read (`convert_error`). */
export const CONVERT_ERROR_EXIT = 2
/** The values of this file cannot be hidden. */
export const CANNOT_HIDE_EXIT = 3
/** The text recognition engine or one of its languages is not installed: no fault of the file. */
export const ENGINE_MISSING_EXIT = 4
/** The file has no picture with the key that was asked for. */
export const NO_PICTURE_EXIT = 5
