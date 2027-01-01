import { useState } from 'react'
import type { Concert } from './ConcertList'
import { Dialog } from './parts/Dialog'

const ROWS = ['A', 'B', 'C', 'D']
const TAKEN = new Set(['A3', 'A4', 'C1'])

export function Seats({ concert, seats, onSeats }: { concert: Concert; seats: string[]; onSeats(seats: string[]): void }) {
  const [isAsking, setIsAsking] = useState(false)
  const toggle = (seat: string) => onSeats(seats.includes(seat) ? seats.filter((s) => s !== seat) : [...seats, seat])
  return (
    <section aria-labelledby="seats-title">
      <h2 id="seats-title">Seats for {concert.title}</h2>
      <div className="plan">
        {ROWS.map((row) => (
          <div key={row} className="row">
            {Array.from({ length: 8 }, (_, i) => `${row}${i + 1}`).map((seat) => (
              <button
                key={seat} type="button" disabled={TAKEN.has(seat)} aria-pressed={seats.includes(seat)} aria-label={`Seat ${seat}${TAKEN.has(seat) ? ', taken' : ''}`}
                className={`seat ${TAKEN.has(seat) ? 'red' : seats.includes(seat) ? 'green' : 'grey'}`} onClick={() => toggle(seat)}
              />
            ))}
          </div>
        ))}
      </div>
      <p className="legend">Red seats are taken, green ones are yours.</p>
      <button type="button" onClick={() => setIsAsking(true)}>Help with the seats</button>
      {isAsking && (
        <Dialog title="Which seat is good?" onClose={() => setIsAsking(false)}>
          <p>Row A is next to the stage. From row C on you see all of it.</p>
        </Dialog>
      )}
    </section>
  )
}
