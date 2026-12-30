/** Where a base keeps its documents as files in the made-up RAG Engine (KNW-1), over the lines of the real program, so that a program of its own can do it, too. */
import { type CompanyIndexSettings, CompanyIndexLines, type LineParts } from '../../connectors/company-index/index.ts'
import type { FilesWork, OwnIndexPlace } from '../../search/index.ts'
import { type OwnFiles, StoreProblem } from '../../search/stores/index.ts'

export interface AtGoogle {
  url: string
  project: string
  keyFile: string
  /** The made-up one takes more than Google in a minute. */
  perMinute?: number
}

export function filesPlace({ url, project, keyFile, perMinute = 60_000, ...parts }: AtGoogle & Pick<LineParts, 'fetch'>, areaId: string, more: Partial<OwnFiles<never>> = {}): { place: OwnIndexPlace; close(): void } {
  const settings = { base: 'any', use: 'write', store: 'rag-engine', sign_in: 'key', url, project, region: 'europe-west3', at_once: 8, per_second: 1_000 } as unknown as CompanyIndexSettings
  const lines = new CompanyIndexLines({ ...parts, connectionOf: () => Promise.resolve({ settings, secret: keyFile }) })
  const files = <T>({ timeoutMs, signal, mayWrite }: { timeoutMs: number; signal?: AbortSignal; mayWrite?: true }, work: FilesWork<T>): Promise<T> =>
    lines.with('rag-engine', { areaId, connection: 'corpora', timeoutMs, ...(signal && { signal }), ...(mayWrite && { mayWrite }) }, (one, line, ends) => work({ ...one.ownFiles!, perMinute, ...more }, line, ends))
  return {
    place: { connection: 'corpora', title: 'RAG Engine', whose: 'RAG Engine in the project "p", region "europe-west3"', place: `rag/${url}`, texts: true, names: { begins: 'nexgile', between: '-' }, files, run: () => Promise.reject(new StoreProblem('cannot', 'It keeps whole files.')) },
    close: () => lines.close(),
  }
}
