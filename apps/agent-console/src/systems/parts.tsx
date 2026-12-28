/** Small parts that the pages of the ready connections share. */
import { Fragment, useRef, useState, type ReactNode } from 'react'
import type { TextKey } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { visible } from '../ui/outside.ts'
import { Said } from '../ui/Voice.tsx'
import { type State, type SystemState, type Tone, TONES } from './state.ts'

const LOOKS: Record<Tone, string> = { good: 'bg-success-tint', bad: 'bg-destructive-tint text-destructive', info: 'bg-info-tint', none: 'bg-fill-selected' }

/** A word or two with a colour behind them. The words carry the meaning. */
export const Pill = ({ tone = 'none', children }: { tone?: Tone; children: ReactNode }) => (
  <span className={`inline-block max-w-full rounded-2xl px-2.5 py-0.5 text-label font-medium break-words ${LOOKS[tone]}`}>{children}</span>
)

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

export interface CopyTextProps {
  text: string
  /** What the text is, for a person who does not see the page. */
  name: string
  label: string
  copied: TextKey
  /** The browser did not let the page do it: the text is marked, and the person copies it. */
  notCopied: TextKey
  look?: 'main' | 'usual'
}

/** A text to take along, with the button that copies it. */
export function CopyText({ text, name, label, copied, notCopied, look }: CopyTextProps) {
  const { t } = useTexts()
  const box = useRef<HTMLElement>(null)
  const [said, setSaid] = useState<{ text: TextKey } | null>(null)
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setSaid({ text: copied })
    } catch {
      if (box.current) globalThis.getSelection()?.selectAllChildren(box.current)
      setSaid({ text: notCopied })
    }
  }
  return (
    <div className="space-y-2">
      {/* long lines go on below: a box that scrolls sideways would need a stop for the keyboard */}
      <pre aria-label={name} role="group" className="rounded-md border bg-paper px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere">
        <code ref={box}>{visible(text)}</code>
      </pre>
      <div className="flex flex-wrap items-center gap-3">
        <Button look={look} onClick={() => void copy()}>
          {label}
        </Button>
        <Said when={said} className="text-label">
          {said && t(said.text)}
        </Said>
      </div>
    </div>
  )
}
