/** What workflows keep for their next run, without a database (#2084): for the tests of what stands around it. */
import type { KeptValue } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'
import { changeOf, saying, whyNotEntry } from '../kept-values/change.ts'
import type { KeptDeed, KeptPlace, KeptResult, KeptValues, OneKept } from '../kept-values/index.ts'

export class MadeUpKeptValues implements KeptValues {
  /** By whose value it is. */
  readonly values = new Map<string, Json>()
  /** The entries of the long lists. */
  readonly entries = new Map<string, Set<string>>()
  private readonly calls = new Map<string, KeptResult>()

  /** `repeated`: a run and those that it repeats. */
  constructor(private readonly repeated: (runId: string) => readonly string[] = (runId) => [runId]) {}

  static nameOf({ scope: { areaId }, package: of, workflow }: Pick<KeptPlace, 'package' | 'workflow'> & { scope: { areaId: string } }, name: string, key: string | null = null): string {
    return [areaId, of, workflow, name, ...(key === null ? [] : [key])].join('/')
  }

  async find(place: KeptPlace, values: readonly OneKept[]): Promise<{ values: { [name: string]: Json }; found: string[] }> {
    const found = values.flatMap(({ name, key }) => ((this.values.get(MadeUpKeptValues.nameOf(place, name, key)) ?? null) === null ? [] : [name]))
    return { found, values: saying(Object.fromEntries(values.map(({ name, is, key }) => [name, this.values.get(MadeUpKeptValues.nameOf(place, name, key)) ?? is.begin ?? null]))).output }
  }

  async change(place: KeptPlace, { name, is, key }: OneKept, { way, value, onlyIf, requestKey }: KeptDeed): Promise<KeptResult> {
    const whose = MadeUpKeptValues.nameOf(place, name, key)
    const call = `${place.scope.runId}/${requestKey}`
    const before = way === 'look' ? undefined : this.repeated(place.scope.runId).map((runId) => this.calls.get(`${runId}/${requestKey}`)).find((one) => one !== undefined && ('output' in one || one === this.calls.get(call)))
    if (before) return before
    const done = is.entries === undefined ? this.changeValue(whose, { name, is, key }, { way, value, ...(onlyIf !== undefined && { onlyIf }) }) : (whyNotEntry(is, name, value) ?? this.changeEntry(whose, way, String(value)))
    this.calls.set(call, done)
    return done
  }

  private changeValue(whose: string, { name, is }: { name: string; is: KeptValue; key: string | null }, deed: Pick<KeptDeed, 'way' | 'value' | 'onlyIf'>): KeptResult {
    const change = changeOf({ name, is, kept: this.values.get(whose) ?? null, ...deed })
    if ('refused' in change) return change
    if (change.write) this.values.set(whose, change.write.value)
    return { output: change.output }
  }

  private changeEntry(whose: string, way: KeptDeed['way'], entry: string): KeptResult {
    const list = this.entries.get(whose) ?? new Set<string>()
    const wasThere = list.has(entry)
    if (way === 'put') list.add(entry)
    if (way === 'forget') list.delete(entry)
    this.entries.set(whose, list)
    return saying({ wasThere })
  }
}
