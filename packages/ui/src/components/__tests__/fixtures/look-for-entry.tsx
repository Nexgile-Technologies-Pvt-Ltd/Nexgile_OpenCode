/** A list whose lines take their time to draw, and the field that finds something in it. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LookFor } from '../../LookFor.tsx'

const MS_OF_A_LINE = 4
const ALL = Array.from({ length: 100 }, (_, at) => `Line ${at}`)

function Line({ name }: { name: string }) {
  const until = performance.now() + MS_OF_A_LINE
  while (performance.now() < until);
  return <li>{name}</li>
}

function List() {
  const [words, setWords] = useState('')
  const found = ALL.filter((name) => name.toLowerCase().includes(words.toLowerCase()))
  return (
    <>
      <LookFor aria-label="Find" maxLength={10} value={words} onLook={setWords} />
      <button type="button" onClick={() => setWords('')}>All</button>
      <button type="button" onClick={() => setWords('line 7')}>Seven</button>
      <p data-words>{words}</p>
      <ul>{found.map((name) => <Line key={name} name={name} />)}</ul>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<List />)
