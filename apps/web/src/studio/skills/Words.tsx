/** The text of a file of a skill, with the line that a notice speaks of (LIB-2). */
import { useEffect, useRef } from 'react'
import { written } from '@nexgile/agent-spec/signs'
import { FOCUS } from '../changes/parts'

const PRE = `min-h-48 min-w-0 overflow-auto rounded-lg border border-border bg-sunken p-3 font-mono text-label-sm whitespace-pre-wrap [font-variant-ligatures:none] wrap-anywhere ${FOCUS}`

export function Words({ children, label, line = null, lang, className = 'max-h-[32rem]' }: { children: string; label: string; line?: number | null; /** Where it is known. */ lang?: string; className?: string }) {
  const mark = useRef<HTMLElement>(null)
  // In braces: a browser of today answers scrolling with a promise, and React takes what an effect gives back for its end
  useEffect(() => { mark.current?.scrollIntoView({ block: 'nearest' }) }, [line, children])
  const lines = line === null ? [] : children.split('\n')
  const isThere = line !== null && line <= lines.length
  return (
    <pre dir="auto" lang={lang} tabIndex={0} aria-label={label} className={`${PRE} ${className}`} data-skill-words="">
      {isThere ? <>{written(lines.slice(0, line - 1).map((one) => `${one}\n`).join(''))}<mark ref={mark} className="block rounded-xs bg-accent-tint text-foreground outline-1 outline-accent" data-skill-line={line}>{written(lines[line - 1]!) || ' '}</mark>{written(lines.slice(line).join('\n'))}</> : written(children)}
    </pre>
  )
}
