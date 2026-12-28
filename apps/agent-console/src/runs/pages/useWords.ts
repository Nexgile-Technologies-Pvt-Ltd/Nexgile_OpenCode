import { useMemo } from 'react'
import type { Answer } from '../../api/client.ts'
import { useConsole } from '../../state/console.tsx'
import type { Followed } from '../follow.ts'
import type { Times } from '../times.ts'
import type { RunNames } from '../types.ts'
import { Words } from '../words.ts'

/** The words for what is in the record of a run. They stay the same ones while it goes on, unless a name comes new. */
export function useWords({ package: name, release, names }: Pick<Answer<'runs.get'>, 'package' | 'release' | 'names'>, { people, keys }: Followed, times: Times): Words {
  const { texts } = useConsole()
  // a run that goes on is asked for every few seconds, with the same names
  const known = JSON.stringify(names)
  return useMemo(() => new Words(texts, { release: `${name} ${release.version}`, ...names, people, keys } satisfies RunNames, times), [texts, times, known, name, release.version, people, keys])
}
