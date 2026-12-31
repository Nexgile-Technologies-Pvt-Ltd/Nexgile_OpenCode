import { useEffect, useState } from 'react'
import { Heart, Trash } from './parts/icons'

export interface Concert { id: string; title: string; hall: string; day: string; picture: string; soldOut: boolean }

export function ConcertList({ onChoose }: { onChoose(concert: Concert): void }) {
  const [concerts, setConcerts] = useState<Concert[] | null>(null)
  const [error, setError] = useState('')
  const [words, setWords] = useState('')
  const [liked, setLiked] = useState<string[]>([])

  useEffect(() => {
    fetch('/api/concerts').then((r) => r.json()).then(setConcerts, () => setError('The concerts could not be loaded.'))
  }, [])

  const shown = concerts?.filter((c) => c.title.toLowerCase().includes(words.toLowerCase()))
  return (
    <section id="concerts" aria-labelledby="concerts-title">
      <h1 id="concerts-title">Concerts in town</h1>
      <input type="search" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Find a concert" />
      {error && <p role="alert">{error}</p>}
      <p role="status">{shown ? `${shown.length} concerts` : 'Loading'}</p>
      <ul className="cards">
        {shown?.map((concert) => (
          <li key={concert.id} className="card">
            <img src={concert.picture} alt="" />
            <h2>{concert.title}</h2>
            <p>{concert.hall}, <time dateTime={concert.day}>{new Date(concert.day).toLocaleDateString('en')}</time></p>
            {concert.soldOut
              ? <p className="sold">Sold out</p>
              : <div className="choose" onClick={() => onChoose(concert)}>Choose seats</div>}
            <button type="button" onClick={() => setLiked(liked.includes(concert.id) ? liked.filter((l) => l !== concert.id) : [...liked, concert.id])}>
              <Heart filled={liked.includes(concert.id)} />
            </button>
          </li>
        ))}
      </ul>
      {liked.length > 0 && (
        <button type="button" aria-label="Forget all concerts that you like" onClick={() => setLiked([])}><Trash /></button>
      )}
    </section>
  )
}
