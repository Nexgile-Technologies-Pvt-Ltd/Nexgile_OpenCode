/** The files that people gave with an answer, in memory (#1656). */
import type { RowsRead } from '@nexgile/agent-spec/data-step'
import type { CaseFiles, FileOfCase } from '../agent-step/index.ts'
import { createDocumentReader, type RowsOrder } from '../documents/index.ts'

export class MemoryCaseFiles implements CaseFiles {
  /** By the number of the file. All cases have the same. `tables`: those whose rows a step takes, written as CSV. */
  constructor(readonly all: Readonly<Record<string, FileOfCase>> = {}, readonly tables: Readonly<Record<string, string>> = {}) {}

  async read(_scope: unknown, id: string): Promise<FileOfCase | null> {
    return structuredClone(this.all[id] ?? null)
  }

  async rows(_scope: unknown, id: string, order: RowsOrder, signal?: AbortSignal): Promise<RowsRead | null> {
    const table = this.tables[id]
    return table === undefined ? null : createDocumentReader().rows('text/csv', new TextEncoder().encode(table), order, signal)
  }
}
