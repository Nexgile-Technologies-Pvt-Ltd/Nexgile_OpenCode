/** What the looks at the sources of the company map need of the running service (CMP-8). */
import { type DataEnv, dataEnv } from '../../data-connections/env.ts'
import type { AppDeps } from '../../http/deps.ts'
import { sourcesEnv, type SourcesEnv } from '../sources/env.ts'
import type { MapEnv } from '../service.ts'

export interface WatchEnv extends MapEnv, Pick<SourcesEnv, 'db' | 'isOn' | 'isDataOn' | 'log'>, Pick<DataEnv, 'queue' | 'notifier'> {}

export function watchEnv(deps: AppDeps): WatchEnv {
  const { db, now, log, audit, isOn, isDataOn } = sourcesEnv(deps)
  const { queue, notifier } = dataEnv(deps)
  return { db, now, log, audit, isOn, isDataOn, queue, notifier }
}
