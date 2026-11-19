/**
 * A Mermaid diagram that does not parse: what is wrong, then its source (ART-17, #250).
 * Doc artifacts show it in place of a blank block, and the Mermaid artifact renderer
 * (ART-18, #251) shows it for a whole diagram.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/utils'
import { CodeBlock } from './CodeBlock'

export interface MermaidDiagramErrorProps {
  /** The parser's message. */
  message: string
  /** The diagram's source, shown as written. */
  code: string
  className?: string
}

/** The parser's message on one line, without the stack or the code excerpt some parsers append. */
export function mermaidErrorLine(message: string): string {
  const first = message.split('\n').map(line => line.trim()).find(Boolean) ?? ''
  return first.length > 240 ? `${first.slice(0, 239)}…` : first
}

export function MermaidDiagramError({ message, code, className }: MermaidDiagramErrorProps) {
  const { t } = useTranslation()
  const line = mermaidErrorLine(message)
  return (
    <figure className={cn('my-2 overflow-hidden rounded-md border border-destructive/40', className)} data-mermaid-error="">
      <figcaption className="flex flex-col gap-0.5 bg-destructive-tint px-3 py-2 text-label-lg">
        <span className="font-semibold text-destructive">{t('artifacts.mermaid.errorTitle')}</span>
        {line && <span className="text-foreground">{line}</span>}
      </figcaption>
      <CodeBlock code={code} language="mermaid" mode="full" className="m-0 rounded-none border-0" />
    </figure>
  )
}
