import * as React from 'react'
import { InlineCode } from './CodeBlock'

// `code`, **bold** that stands as words do (the stars of `src/**/api/**` are a pattern's), or [the words](of a web address)
const MARKED = /`([^`\n]+)`|(?<![^\s("'])\*\*(?=\S)([^*\n]*[^*\s])\*\*(?![\w*/])|\[([^\]\n]+)\]\(https?:\/\/[^\s()]+\)/g

/**
 * A few words an agent wrote for a card (a thread's report, a question to the person): its lines as they are, with what stands in backticks as code, what stands
 * between two stars bold, a link as its words (the thread itself has the link) and a list's dashes as dots. Nothing else of Markdown is read, because a card shows a sentence
 * and not a document.
 */
export function TextWithCode({ text: written }: { text: string }): React.ReactElement {
  const text = written.replace(/^([ \t]*)[-*] (?=\S)/gm, '$1• ')
  const parts: React.ReactNode[] = []
  let end = 0
  for (const match of text.matchAll(MARKED)) {
    if (match.index > end) parts.push(text.slice(end, match.index))
    parts.push(match[1] !== undefined
      ? <InlineCode key={match.index}>{match[1]}</InlineCode>
      : match[2] !== undefined
        ? <strong key={match.index} className="font-semibold"><TextWithCode text={match[2]} /></strong>
        : <TextWithCode key={match.index} text={match[3]!} />)
    end = match.index + match[0].length
  }
  if (end < text.length) parts.push(text.slice(end))
  return <>{parts}</>
}
