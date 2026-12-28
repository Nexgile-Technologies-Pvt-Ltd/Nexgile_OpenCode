/** What the settings of an area say about files. */
import type { VirusScanner } from './viruses/index.ts'

/** The largest file. It is that of an answer to a question too. */
export const MOST_OF_A_FILE = 50 * 1024 * 1024
/** Of a field that names no limit of its own. */
export const USUAL_MOST_OF_A_FILE = 25 * 1024 * 1024
/** What one person or one program can have here that no run has begun with. */
export const MOST_UNUSED = { files: 200, bytes: 2 * 1024 * 1024 * 1024 }
/** On their way into knowledge bases: ten changes of 200 documents at the same moment, while a file for a run that never began does not stand in the way of any. */
export const MOST_FOR_BASES = { files: 2_000, bytes: 4 * 1024 * 1024 * 1024 }
/** The new texts of one reading of a site or a folder, which come into the base together. */
export const MOST_FOR_SOURCE = { files: 10_000, bytes: 10 * 1024 * 1024 * 1024 }

export interface FileRules {
  /** A file goes this long after its last byte has arrived, when no run has begun with it. */
  keepUnusedMs: number
  /** Null: nobody looks for viruses, and every page that takes a file says so. */
  scanner: VirusScanner | null
  /** While the program for viruses is away: files wait for it, or are refused. None goes on without a look. */
  whenAway: 'wait' | 'refuse'
}

export const USUAL_FILE_RULES: FileRules = { keepUnusedMs: 24 * 60 * 60 * 1000, scanner: null, whenAway: 'wait' }
