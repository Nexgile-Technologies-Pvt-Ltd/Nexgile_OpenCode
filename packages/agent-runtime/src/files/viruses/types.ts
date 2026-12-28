/** A program of the company that looks for viruses. The Runtime has none of its own: it asks the one that the settings of the area name. */
export interface VirusScanner {
  /** For the record and for the page: "ClamAV" or "ICAP". */
  readonly name: string
  /**
   * Looks at the whole file. Reads `bytes` once and to the end, unless the answer comes before that.
   *
   * - Repeat: looks again.
   * - Away: throws `ScannerAway`, also when it does not answer in time or says something that nobody understands. It never takes silence for "clean".
   * - Cancel: rejects with the reason of `signal`.
   */
  look(file: ScannedFile, signal?: AbortSignal): Promise<Finding>
  /** Whether it answers. Throws `ScannerAway`. */
  check(signal?: AbortSignal): Promise<void>
}

export interface ScannedFile {
  /** A name that the scanner may write down. Never the one that a person gave: it can say something about somebody. */
  name: string
  size: number
  bytes: AsyncIterable<Uint8Array>
}

/** `refused`: it does not look at such a file, such as one that is too large for its settings. */
export type Finding = { kind: 'clean' } | { kind: 'found'; virus: string } | { kind: 'refused'; reason: string }

/** Nobody knows whether the file is clean. */
export class ScannerAway extends Error {
  override readonly name = 'ScannerAway'
}
