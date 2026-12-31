/** A key or a secret that the Runtime shows this one time: a person copies it, and says that they have it. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { TextKey } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { Button } from './Button.tsx'
import { Said } from './Voice.tsx'

export interface ShownOnceProps {
  title: string
  /** That it is shown now and never again. */
  once: string
  value: string
  copy: string
  /** On the button that takes it away. */
  kept: string
  close(): void
  children?: ReactNode
}

export function ShownOnce({ title, once, value, copy: copyWords, kept, close, children }: ShownOnceProps) {
  const { t } = useTexts()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const text = useRef<HTMLElement>(null)
  const [copied, setCopied] = useState<{ text: TextKey } | null>(null)
  useEffect(() => heading.current?.focus(), [])
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied({ text: 'shell.copied' })
    } catch {
      // the browser does not let the page do it: the value is marked, and the person copies it
      if (text.current) globalThis.getSelection()?.selectAllChildren(text.current)
      setCopied({ text: 'shell.copied.not' })
    }
  }
  return (
    <section aria-labelledby={`${id}-title`} className="mb-4 space-y-3 rounded-lg border-2 border-success/40 bg-success-tint px-4 py-4">
      <h3 ref={heading} tabIndex={-1} id={`${id}-title`} className="text-label-lg font-semibold break-words">
        {title}
      </h3>
      <p className="text-label font-medium">{once}</p>
      <code ref={text} className="block rounded-md border bg-paper px-3 py-2 font-mono text-mono-ui break-all select-all">
        {value}
      </code>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void copy()}>{copyWords}</Button>
        <Said when={copied} className="text-label">
          {copied && t(copied.text)}
        </Said>
      </div>
      {children}
      <Button look="main" onClick={close}>
        {kept}
      </Button>
    </section>
  )
}
