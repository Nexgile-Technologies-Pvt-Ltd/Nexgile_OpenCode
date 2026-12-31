const MB = 1024 * 1024

/**
 * With so much memory at most, a file of 100 MB of this kind is read (STP-7). The page Files of the Console says it to whoever decides how large files can be, and
 * `__tests__/large-files.test.ts` gives the process that reads no more than that.
 */
export const MEMORY_OF_READING = {
  pdf: 300 * MB, scan: 300 * MB, word: 250 * MB, excel: 250 * MB, csv: 250 * MB, powerpoint: 200 * MB, zip: 350 * MB, email: 350 * MB,
} as const
export type LargeKind = keyof typeof MEMORY_OF_READING
export const LARGE_KINDS = Object.keys(MEMORY_OF_READING) as LargeKind[]
