/**
 * A field that finds something in a list on the page. What somebody types is there at once, and the list follows: to draw a thousand lines again
 * takes a second on a slow computer, and for so long a letter was not there. Where the next letter comes before that, the list of the one before
 * is not finished.
 */
import { type ComponentPropsWithoutRef, forwardRef, startTransition, useState } from 'react'

export interface LookForProps extends Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'value' | 'defaultValue' | 'onChange'> {
  value: string
  /** What the list is to have. Several letters can come as one. */
  onLook(words: string): void
}

export const LookFor = forwardRef<HTMLInputElement, LookForProps>(function LookFor({ value, onLook, ...rest }, ref) {
  const [typed, setTyped] = useState(value)
  /** What the list has: it arrives together with the list. Another `value` comes from the page, which emptied it or went back to another address. */
  const [settled, setSettled] = useState(value)
  if (value !== settled) {
    setSettled(value)
    setTyped(value)
  }
  return (
    <input
      {...rest}
      ref={ref}
      type="search"
      value={typed}
      onChange={({ target }) => {
        const words = target.value
        setTyped(words)
        startTransition(() => {
          setSettled(words)
          onLook(words)
        })
      }}
    />
  )
})
