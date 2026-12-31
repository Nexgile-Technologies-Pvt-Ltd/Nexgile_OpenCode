/** In the form of something that starts when nobody is there, such as a schedule: which of several connections its runs work with. */
import type { ReactNode } from 'react'
import type { Chosen, FormChoices } from '../chosen.ts'
import { lostNames, withUsual } from '../later.ts'
import { ChooseConnections } from './ChooseConnections.tsx'
import { Lost } from './Lost.tsx'

export interface ChooseForLaterProps {
  all: readonly FormChoices[]
  chosen: Chosen
  /** By the name of the connection. */
  wrongOf(name: string): ReactNode
  set(name: string, chosen: Chosen): void
  hint: string
}

export function ChooseForLater({ all, chosen, wrongOf, set, hint }: ChooseForLaterProps) {
  const lost = lostNames(all, chosen)
  const problems = new Map(all.flatMap(({ name }): Array<[string, ReactNode]> => (wrongOf(name) === null ? [] : [[name, wrongOf(name)]])))
  return (
    <>
      {all.map((one) => (
        <ChooseConnections key={one.name} all={[one]} chosen={withUsual(all, chosen)} onChoose={(next) => set(one.name, { ...chosen, [one.name]: next[one.name]! })} problems={problems} hint={hint} />
      ))}
      {lost.map((name) => (
        <Lost key={name} name={name} takeOut={() => set(name, Object.fromEntries(Object.entries(chosen).filter(([one]) => one !== name)))} />
      ))}
    </>
  )
}
