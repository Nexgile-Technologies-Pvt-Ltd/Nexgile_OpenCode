/**
 * A search result's snippet (SPC-14): the server's plain text with `<mark>` around the ranges it marks. Every part
 * is React text, so a document holding HTML shows it as characters; the only elements added are the marks.
 */
import type { SpecsSearchSnippet } from '@nexgile/platform-client'
import { snippetParts } from './model'

export function Snippet({ snippet, className = '', asWritten, escapes }: { snippet: SpecsSearchSnippet; className?: string; /** With every sign: code, and what is plain text already. */ asWritten?: boolean; /** False: its backslashes are characters of the text. */ escapes?: boolean }) {
  const parts = snippetParts(snippet, { asWritten, escapes })
  if (parts.length === 0) return null
  return (
    <p className={`whitespace-pre-line break-words text-label-sm text-foreground/80 [overflow-wrap:anywhere] ${className}`} data-search-snippet="">
      {parts.map((part, index) =>
        part.marked ? (
          <mark key={index} className="rounded-sm bg-accent/20 px-0.5 text-foreground">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  )
}
