/** The ways to the other pages of a list. */
import { flushSync } from 'react-dom'
import { Button } from './Button.tsx'

export interface ListPagesProps {
  label: string
  /** Null: there is none. The first one leads back, such as to the newest. */
  back: { text: string; go(): void } | null
  on: { text: string; go(): void } | null
}

export function ListPages({ label, back, on }: ListPagesProps) {
  return (
    <nav aria-label={label} className="mt-3 flex flex-wrap gap-3 empty:hidden">
      {[back, on].map(
        (way) =>
          way && (
            <Button
              key={way.text}
              onClick={({ currentTarget }) => {
                // the button goes away with its page, and the next page begins above: so the heading of the list has the focus. Where the whole page
                // waits for the answer, that one goes away too, and the heading of the page has it
                const part = currentTarget.closest('section')
                flushSync(() => way.go())
                const heading = (part?.isConnected && part.querySelector<HTMLElement>('h2')) || document.querySelector<HTMLElement>('main h1')
                heading?.setAttribute('tabindex', '-1')
                heading?.focus()
              }}
            >
              {way.text}
            </Button>
          ),
      )}
    </nav>
  )
}
