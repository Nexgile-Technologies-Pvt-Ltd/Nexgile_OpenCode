/** What the open documents of a project share: one read serves all of them, and is asked for again when somebody needs it and some time has passed. */
import { codeOf, statusOf } from '../../shell/errors'
import type { SpecsClient } from '../hooks/useSpecsProject'

interface Entry<T> {
  at: number
  value: T
  loading: Promise<T> | null
}

export interface KeptList<T> {
  /** Read again when the last read is older than `refreshMs`. Never throws: a refusal is `none`, and after any other failure the last one stays. */
  read(api: SpecsClient, orgId: string, projectId: string, opts?: { now?: () => number; refreshMs?: number }): Promise<T>
  /** The next document that needs it reads it again. */
  forget(): void
}

export function keptList<T>(none: T, usualMs: number, ask: (api: SpecsClient, params: { orgId: string; projectId: string }) => Promise<T>): KeptList<T> {
  let entries = new WeakMap<SpecsClient, Map<string, Entry<T>>>()
  return {
    read(api, orgId, projectId, opts = {}) {
      const now = opts.now ?? Date.now
      let projects = entries.get(api)
      if (!projects) entries.set(api, (projects = new Map()))
      const key = `${orgId}/${projectId}`
      const known = projects.get(key)
      if (known?.loading) return known.loading
      if (known && now() - known.at < (opts.refreshMs ?? usualMs)) return Promise.resolve(known.value)
      const entry: Entry<T> = { at: now(), value: known?.value ?? none, loading: null }
      projects.set(key, entry)
      entry.loading = (async () => {
        try {
          entry.value = await ask(api, { orgId, projectId })
        } catch (error) {
          const status = statusOf(error)
          if (status === 403 || status === 404 || codeOf(error) === 'feature_disabled') entry.value = none
        } finally {
          entry.loading = null
        }
        return entry.value
      })()
      return entry.loading
    },
    forget() {
      entries = new WeakMap()
    },
  }
}
