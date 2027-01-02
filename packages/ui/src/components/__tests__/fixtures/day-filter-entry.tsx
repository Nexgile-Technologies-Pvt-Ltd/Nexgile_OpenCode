/** Every day that a list is narrowed by, one after the other, and a button that shows the whole list again. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installHalfDates } from '../../../lib/half-dates.ts'
import { DayFilter } from '../../DayFilter.tsx'

installHalfDates(() => 'Not a whole day')

function List() {
  const [days, setDays] = useState(['2026-11-01'])
  const onDay = (day: string): void => setDays([...days, day])
  return (
    <>
      <label>To this day <DayFilter value={days.at(-1)!} onDay={onDay} min="2026-10-05" max="2027-06-30" /></label>
      <button type="button" onClick={() => onDay('')}>Show all</button>
      <output>{days.map((day) => day || 'all').join(', ')}</output>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<List />)
