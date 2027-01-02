import * as React from 'react'
import { InlineCode } from './CodeBlock'

// `code`, `` code with a ` in it ``, **bold** that stands as words do (the stars of `src/**/api/**` are a pattern's), or [the words](of a web address)
const MARKED = /`` ([^\n]+?) ``|`([^`\n]+)`|(?<![^\s("'])\*\*(?=\S)([^*\n]*[^*\s])\*\*(?![\w*/])|\[([^\]\n]+)\]\(https?:\/\/[^\s()]+\)/g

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
    const code = match[1] ?? match[2]
    parts.push(code !== undefined
      ? <InlineCode key={match.index}>{code}</InlineCode>
      : match[3] !== undefined
        ? <strong key={match.index} className="font-semibold"><TextWithCode text={match[3]} /></strong>
        : <TextWithCode key={match.index} text={match[4]!} />)
    end = match.index + match[0].length
  }
  if (end < text.length) parts.push(text.slice(end))
  return <>{parts}</>
}
