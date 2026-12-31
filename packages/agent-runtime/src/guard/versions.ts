/** The versions of the named policies of an area (GRD-6). Each change of the setting `guards.<name>` is one, and none is ever changed again. */
import type { SettingRow } from '../store/index.ts'
import { type GuardPolicy, guardPolicySchema, type NamedPolicy } from './policy.ts'

export const GUARDS = 'guards'

export interface PolicyVersion {
  version: number
  /** Of the change of the settings. */
  number: number
  at: Date
  by: string
  reason: string
  /** Null: this program cannot read it. */
  policy: GuardPolicy | null
}

/** By name, the oldest first, from all changes of these settings in their order. A policy that somebody took away has none until it is made again: then it goes on counting. */
export class PolicyVersions {
  private readonly of = new Map<string, { versions: PolicyVersion[]; isThere: boolean }>()
  /** The last change that was read. */
  last = 0

  add(rows: ReadonlyArray<Pick<SettingRow, 'name' | 'number' | 'value' | 'at' | 'by' | 'reason'>>): void {
    for (const { name, number, value, at, by, reason } of rows) {
      const [kind, key] = name.split('.', 2)
      if (kind !== GUARDS || key === undefined || number <= this.last) continue
      const known = this.of.get(key) ?? { versions: [], isThere: false }
      this.of.set(key, known)
      known.isThere = value !== null
      if (value === null) continue
      const read = guardPolicySchema.safeParse(value)
      known.versions.push({ version: known.versions.length + 1, number, at, by, reason, policy: read.success ? read.data : null })
    }
  }

  /** Those of a policy that is there. */
  list(name: string): readonly PolicyVersion[] {
    const known = this.of.get(name)
    return known?.isThere ? known.versions : []
  }
  names = (): string[] => [...this.of].flatMap(([name, { isThere }]) => (isThere ? [name] : [])).sort()

  /** `version`: left out, the newest. Null: there is none, or this program cannot read it. */
  find(name: string, version?: number): NamedPolicy | null {
    const all = this.list(name)
    const found = version === undefined ? all.at(-1) : all[version - 1]
    return found?.policy ? { name, version: found.version, policy: found.policy } : null
  }
}
