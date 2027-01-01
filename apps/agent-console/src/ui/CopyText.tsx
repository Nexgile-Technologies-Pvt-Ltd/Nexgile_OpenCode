/** A text to take along, such as an address that belongs into another program, with the button that copies it. */
import { outOfItsPlace } from '@nexgile/ui/from-right'
import { type ReactNode, useRef, useState } from 'react'
import type { TextKey } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { Button } from './Button.tsx'
import { visible } from './outside.ts'
import { Said } from './Voice.tsx'

export interface CopyTextProps {
  text: string
  /** What the text is, for a person who does not see the page. */
  name: string
  label: string
  copied: TextKey
  /** The browser did not let the page do it: the text is marked, and the person copies it. */
  notCopied: TextKey
  look?: 'main' | 'usual'
  /** On a grey ground, where what comes back stands below it on a white one. */
  isGrey?: boolean
  /** What stands beside the button, such as where the text comes from. */
  beside?: ReactNode
  /** What stands above the text, with the button at the end of its line: the ways to write the same. */
  above?: ReactNode
}

export function CopyText({ text, name, label, copied, notCopied, look, isGrey = false, beside, above }: CopyTextProps) {
  const { t } = useTexts()
  const box = useRef<HTMLElement>(null)
  const [said, setSaid] = useState<{ text: TextKey } | null>(null)
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(outOfItsPlace(text))
      setSaid({ text: copied })
    } catch {
      if (box.current) globalThis.getSelection()?.selectAllChildren(box.current)
      setSaid({ text: notCopied })
    }
  }
  const button = (
    <Button look={look} onClick={() => void copy()}>
      {label}
    </Button>
  )
  return (
    <div className="space-y-2">
      {above && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">{above}</div>
          {button}
        </div>
      )}
      {/* long lines go on below: a box that scrolls sideways would need a stop for the keyboard */}
      <pre aria-label={name} role="group" className={`rounded-md border px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere [font-variant-ligatures:none] ${isGrey ? 'bg-fill-selected' : 'bg-paper'}`}>
        <code ref={box}>{visible(text)}</code>
      </pre>
      <div className="flex flex-wrap items-center gap-3">
        {!above && button}
        {beside}
        <Said when={said} className="text-label">
          {said && t(said.text)}
        </Said>
      </div>
    </div>
  )
}
