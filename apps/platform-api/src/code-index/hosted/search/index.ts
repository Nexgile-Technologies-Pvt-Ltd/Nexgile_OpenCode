/** Questions to the code index on the platform (WIS-1), put together from the dependencies of platform-api once per process. Nothing runs before the first question. */
import type { AppDeps } from '../../../http/deps.ts'
import { createHostedCodeMetrics } from '../metrics.ts'
import { CodeCopies } from './copies.ts'
import { CodeCopy, type CopyOptions } from './copy.ts'
import { HostedCodeSearch } from './service.ts'

export { CODE_COPIES_PATH } from './copies.ts'
export * from './service.ts'

type SearchDeps = Pick<AppDeps, 'config' | 'db' | 'now' | 'logger' | 'metrics' | 'objects' | 'keys' | 'flags' | 'git'>

export function createHostedCodeSearch(deps: SearchDeps, o: Partial<Pick<CopyOptions, 'threads' | 'idleMs' | 'createThread'>> = {}): HostedCodeSearch {
  const { config, db, logger, now, keys } = deps
  const metrics = createHostedCodeMetrics(deps.metrics.registry)
  const copy = new CodeCopy({
    env: { db, logger, now, keys, metrics, objects: deps.objects }, folder: config.codeIndex.dir, diskBytes: config.codeIndex.diskBytes, memoryBytes: config.codeIndex.memoryBytes,
    threads: Math.max(1, Math.min(4, navigator.hardwareConcurrency - 1)), ...o,
  })
  const copies = new CodeCopies({ config, db, keys, logger, now, copy })
  return new HostedCodeSearch({ db, access: deps, flagOn: (key, orgId) => deps.flags.isEnabled(key as never, { orgId }), copies, metrics, logger, now })
}
