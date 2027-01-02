import { useMemo } from 'react'
import type { Answer } from '../../api/client.ts'
import { useConsole } from '../../state/console.tsx'
import { searchOfRunPath } from '../../knowledge/of-run.ts'
import { areaPath } from '../../state/address.ts'
import type { Followed } from '../follow.ts'
import type { Times } from '../times.ts'
import type { RunNames } from '../types.ts'
import { Words } from '../words.ts'

/** The words for what is in the record of a run. They stay the same ones while it goes on, unless a name comes new. */
export function useWords(area: string, { id, package: name, release, names, children, searches = {}, bases = {} }: Pick<Answer<'runs.get'>, 'id' | 'package' | 'release' | 'names' | 'children' | 'searches' | 'bases'>, { people, keys }: Followed, times: Times): Words {
  const { texts } = useConsole()
  // a run that goes on is asked for every few seconds, with the same names
  const started = Object.fromEntries(children.flatMap(({ id: run, package: of, step }) => (of === name || step === null ? [] : [[step, areaPath(area, 'runs', run)]])))
  const known = JSON.stringify([names, searches, bases, started])
  return useMemo(() => new Words(texts, { release: `${name} ${release.version}`, ...names, people, keys, started, bases, searches: Object.fromEntries(Object.entries(searches).map(([read, base]) => [read, (receipt: string) => searchOfRunPath(area, base, id, receipt)])) } satisfies RunNames, times), [texts, times, area, id, known, name, release.version, people, keys])
}
