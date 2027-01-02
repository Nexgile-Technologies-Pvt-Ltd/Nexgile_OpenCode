/**
 * A day that narrows a list as soon as it is chosen. Somebody who types `02282027` over the day before goes through a field without a day, which would
 * show everything again, and through the years 2, 20 and 202, which show nothing. So only a whole day counts, and a field that is empty; what is half
 * says so when the field is left (`lib/half-dates.ts`).
 */
import { type InputHTMLAttributes, useEffect, useRef, useState } from 'react'
import { dropHalfDate, isHalfDate } from '../lib/half-dates.ts'

export interface DayFilterProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'onBlur'> {
  /** The day that the list is narrowed by; empty: by none. */
  value: string
  onDay(day: string): void
}

export function DayFilter({ value, onDay, ...rest }: DayFilterProps) {
  const field = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState(value)
  const [known, setKnown] = useState(value)
  if (known !== value) {
    setKnown(value)
    setTyped(value)
  }
  useEffect(() => {
    // "Show all" takes what was begun away as well
    if (value === '' && field.current) dropHalfDate(field.current)
  }, [value])
  const look = (on: HTMLInputElement): void => {
    if (on.value !== value && !isHalfDate(on)) onDay(on.value)
  }
  return (
    <input
      {...rest}
      ref={field}
      type="date"
      value={typed}
      onChange={({ target }) => {
        setTyped(target.value)
        look(target)
      }}
      // a field that is emptied part by part tells it nobody: for the browser it was empty as soon as the first part was gone
      onBlur={({ target }) => look(target)}
    />
  )
}
