/** The ways to the other pages of a list. */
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
                // the button goes away with its page, and the next page begins above: so the heading of the list has the focus
                const heading = currentTarget.closest('section')?.querySelector<HTMLElement>('h2') ?? document.querySelector<HTMLElement>('main h1')
                way.go()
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
