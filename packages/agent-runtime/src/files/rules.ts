/** What the settings of an area say about files. */
import type { VirusScanner } from './viruses/index.ts'

const MB = 1024 * 1024
/** The largest file that any area can take. */
export const MOST_OF_A_FILE = 100 * MB
/** The largest one of an area whose settings say nothing. What a run makes or gets by itself may be so large in each area: one with a lower limit stops no work. */
export const USUAL_MOST_OF_AN_AREA = 50 * MB
/** The files of one start together, at the most that an area can say. */
export const MOST_OF_A_START = 500 * MB
/** The largest file that a program makes here: all of it lies in the memory, once. */
export const MOST_OF_A_MADE_FILE = 50 * MB
/** Of a field that names no limit of its own, and of a message (`mostFor`). */
export const USUAL_MOST_OF_A_FILE = 25 * 1024 * 1024
/** What one person or one program can have here that no run has begun with. */
export const MOST_UNUSED = { files: 200, bytes: 2 * 1024 * 1024 * 1024 }
/** On their way into knowledge bases: ten changes of 200 documents at the same moment, while a file for a run that never began does not stand in the way of any. */
export const MOST_FOR_BASES = { files: 2_000, bytes: 4 * 1024 * 1024 * 1024 }
/** The new texts of one reading of a site or a folder, which come into the base together. */
export const MOST_FOR_SOURCE = { files: 10_000, bytes: 10 * 1024 * 1024 * 1024 }

/** How much an area takes from people, programs and events. */
export interface FileSizes {
  /** Bytes of one file. */
  file: number
  /** Bytes of all files of one start together. Null: nobody counts them, and no start has more than `MOST_WITH_A_START` files. */
  start: number | null
}
export const USUAL_FILE_SIZES: FileSizes = { file: USUAL_MOST_OF_AN_AREA, start: null }

/**
 * The largest file for a place. One that names no limit takes 25 MB, and in an area that takes larger files than usual as much as the area. `file`:
 * that of the area, which holds whatever a package says.
 */
export const mostFor = (named: number | null | undefined, file: number): number => Math.min(file, named ?? (file > USUAL_MOST_OF_AN_AREA ? file : USUAL_MOST_OF_A_FILE))

/** Of a file that stays in the system in which it lies, and takes no room here (STP-7). A field that takes the largest files there are, or names no limit, takes a link to a larger one too. */
export const mostForLink = (maxBytes: number | null | undefined): number => (maxBytes == null || maxBytes >= MOST_OF_A_FILE ? Infinity : maxBytes)

export interface FileRules {
  sizes: FileSizes
  /** A file goes this long after its last byte has arrived, when no run has begun with it. */
  keepUnusedMs: number
  /** Null: nobody looks for viruses, and every page that takes a file says so. */
  scanner: VirusScanner | null
  /** While the program for viruses is away: files wait for it, or are refused. None goes on without a look. */
  whenAway: 'wait' | 'refuse'
}

export const USUAL_FILE_RULES: FileRules = { sizes: USUAL_FILE_SIZES, keepUnusedMs: 24 * 60 * 60 * 1000, scanner: null, whenAway: 'wait' }
