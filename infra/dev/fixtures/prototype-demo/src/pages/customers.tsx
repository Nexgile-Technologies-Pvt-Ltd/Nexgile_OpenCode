import { useEffect, useState } from 'preact/hooks'
import type { Customer } from '../data/customers.ts'

/** The customers, found by a part of their name. */
export function Customers() {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [search, setSearch] = useState('')
  const [message, setMessage] = useState('')
  const failed = () => setMessage('The customers cannot be reached now. Try again in a minute.')
  useEffect(() => void fetch('/api/customers').then((r) => r.json()).then(setCustomers).catch(failed), [])
  const found = customers.filter((c) => c.name.toLowerCase().includes(search.toLowerCase()))
  const remove = async (id: number) => {
    const answer = await fetch(`/api/customers/${id}`, { method: 'DELETE' }).catch(failed)
    if (answer?.ok) setCustomers(customers.filter((c) => c.id !== id))
    else if (answer) setMessage((await answer.json()).error)
  }

  return (
    <main>
      <p role="status">{message}</p>
      <input type="search" aria-label="Find a customer" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
      {found.length === 0 ? <p>No customer has this name.</p> : null}
      <ul>
        {found.map((c) => (
          <li key={c.id}>
            {c.name}, {c.phone}: {c.bikes.join(', ')} <button onClick={() => remove(c.id)}>Delete</button>
          </li>
        ))}
      </ul>
    </main>
  )
}
