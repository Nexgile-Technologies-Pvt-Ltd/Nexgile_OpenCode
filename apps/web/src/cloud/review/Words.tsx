/** What the reviewing agent wrote, as text with the names from the code in the letters of code. */
import { wordsParts } from './review-words'

export function Words({ text }: { text: string }) {
  return wordsParts(text).map((part, i) =>
    part.isCode ? (
      <code key={i} dir="ltr" className="rounded-xs bg-fill-hover px-1 font-mono text-mono-ui">
        {part.text}
      </code>
    ) : (
      part.text
    ),
  )
}
