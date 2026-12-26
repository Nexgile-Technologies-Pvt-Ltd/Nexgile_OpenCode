/** The files that people gave with an answer, in memory (#1656). */
import type { CaseFiles, FileOfCase } from '../agent-step/index.ts'

export class MemoryCaseFiles implements CaseFiles {
  /** By the number of the file. All cases have the same. */
  constructor(readonly all: Readonly<Record<string, FileOfCase>> = {}) {}

  async read(_scope: unknown, id: string): Promise<FileOfCase | null> {
    return structuredClone(this.all[id] ?? null)
  }
}
