/** Where a base keeps its parts in the made-up Vertex AI Search (KNW-1), over the lines of the real program. The sister of `files-at-google.ts`. */
import { type CompanyIndexSettings, CompanyIndexLines, type LineParts } from '../../connectors/company-index/index.ts'
import type { OwnIndexPlace, OwnWork } from '../../search/index.ts'

export function partsPlace({ url, project, keyFile, texts = false, ...parts }: { url: string; project: string; keyFile: string; texts?: boolean } & Pick<LineParts, 'fetch'>, areaId: string): { place: OwnIndexPlace; close(): void } {
  const settings = { base: 'any', use: 'write', store: 'vertex-ai-search', sign_in: 'key', url, project, region: 'eu', at_once: 8, per_second: 1_000 } as unknown as CompanyIndexSettings
  const lines = new CompanyIndexLines({ ...parts, connectionOf: () => Promise.resolve({ settings, secret: keyFile }) })
  return {
    place: {
      connection: 'rows', title: 'Vertex AI Search', whose: 'Vertex AI Search in the project "p", region "eu"', place: `vais/${url}`, texts, names: { begins: 'nexgile', between: '-' },
      run: <T>({ timeoutMs, signal, mayWrite }: { timeoutMs: number; signal?: AbortSignal; mayWrite?: true }, work: OwnWork<T>): Promise<T> => lines.with('vertex-ai-search', { areaId, connection: 'rows', timeoutMs, ...(signal && { signal }), ...(mayWrite && { mayWrite }) }, (one, line, ends) => work({ ...one.own!, perMinute: 60_000 }, line, ends)),
    },
    close: () => lines.close(),
  }
}
