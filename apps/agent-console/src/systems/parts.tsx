/** Small parts that the pages of the ready connections share. */
import { Fragment } from 'react'
import { useTexts } from '../state/console.tsx'
import { Pill } from '../ui/Pill.tsx'
import { type State, type SystemState, TONES } from './state.ts'

export function StatePill({ state }: { state: State | SystemState }) {
  const { t } = useTexts()
  return <Pill tone={TONES[state]}>{t(`connections.state.${state}`)}</Pill>
}

/** The first letter of a system in a box, as a picture that costs nothing. The name stands beside it. */
export const Mark = ({ name }: { name: string }) => (
  <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-fill-selected text-label-lg font-semibold text-accent">
    {[...name][0]?.toUpperCase()}
  </span>
)

/** `Files.ReadWrite.All`: a long name breaks where a part of it ends, and not in the middle of a word. */
export const Right = ({ name }: { name: string }) => (
  <code className="font-mono text-mono-ui break-words">
    {name.split(/(?<=[:/._])/).map((part, index) => (
      <Fragment key={index}>
        {index > 0 && <wbr />}
        {part}
      </Fragment>
    ))}
  </code>
)
