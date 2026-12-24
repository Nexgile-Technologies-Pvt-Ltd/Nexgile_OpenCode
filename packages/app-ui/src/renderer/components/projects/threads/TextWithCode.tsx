import * as React from 'react'
import { InlineCode } from '@nexgile/ui'

const CODE = /`([^`\n]+)`/g

/**
 * A few words an agent wrote for a card: its lines as they are, with what stands in backticks as code. Nothing else of
 * Markdown is read, because a card shows a sentence and not a document.
 */
export function TextWithCode({ text }: { text: string }): React.ReactElement {
  const parts: React.ReactNode[] = []
  let end = 0
  for (const match of text.matchAll(CODE)) {
    if (match.index > end) parts.push(text.slice(end, match.index))
    parts.push(<InlineCode key={match.index}>{match[1]}</InlineCode>)
    end = match.index + match[0].length
  }
  if (end < text.length) parts.push(text.slice(end))
  return <>{parts}</>
}
