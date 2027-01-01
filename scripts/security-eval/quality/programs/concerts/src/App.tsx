import { useState } from 'react'
import { Basket } from './Basket'
import { type Concert, ConcertList } from './ConcertList'
import { NewsForm } from './NewsForm'
import { Seats } from './Seats'

export function App() {
  const [chosen, setChosen] = useState<Concert | null>(null)
  const [seats, setSeats] = useState<string[]>([])
  return (
    <>
      <header className="top">
        <a href="/" className="brand"><img src="/logo.svg" alt="Concerts in town, start page" /></a>
        <nav aria-label="Main">
          <a href="#concerts">Concerts</a>
          <a href="#news">News by mail</a>
        </nav>
      </header>
      <main>
        <ConcertList onChoose={setChosen} />
        {chosen && <Seats concert={chosen} seats={seats} onSeats={setSeats} />}
        <Basket seats={seats} onRemove={(seat) => setSeats(seats.filter((s) => s !== seat))} />
        <NewsForm />
      </main>
    </>
  )
}
