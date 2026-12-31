import { useState } from 'react'

export function Basket({ seats, onRemove }: { seats: string[]; onRemove(seat: string): void }) {
  const [isOpen, setIsOpen] = useState(false)
  const [message, setMessage] = useState('')
  const buy = async () => {
    const answer = await fetch('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seats }) })
    setMessage(answer.ok ? 'Thank you. The tickets are on their way to you by mail.' : 'The seats were just taken by somebody else.')
    if (answer.ok) setIsOpen(false)
  }
  return (
    <aside aria-label="Basket">
      <button type="button" aria-expanded={isOpen} aria-controls="basket" onClick={() => setIsOpen(!isOpen)}>Basket, {seats.length} seats</button>
      {message && <p className="message">{message}</p>}
      {isOpen && (
        <div className="overlay">
          <div id="basket" className="box">
            <span className="big">Your seats</span>
            <ul>
              {seats.map((seat) => <li key={seat}>{seat} <button type="button" onClick={() => onRemove(seat)}>Remove<span className="hidden"> seat {seat}</span></button></li>)}
            </ul>
            <button type="button" disabled={seats.length === 0} onClick={buy}>Buy</button>
            <button type="button" onClick={() => setIsOpen(false)}>Go on looking</button>
          </div>
        </div>
      )}
    </aside>
  )
}
