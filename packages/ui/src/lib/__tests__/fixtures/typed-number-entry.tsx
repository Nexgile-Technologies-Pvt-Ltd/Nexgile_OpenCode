/** The page of typed-number.browser.test.ts: a field for an amount and one for a whole number, what the form keeps of them, and two buttons that change it from outside. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useNumberInput } from '../../typed-number'

function Form() {
  const [amount, setAmount] = useState<number | undefined>(2.5)
  const [days, setDays] = useState<number | undefined>(undefined)
  const [ofAmount, ofDays] = [useNumberInput({ value: amount, onChange: setAmount }), useNumberInput({ value: days, onChange: setDays, isWhole: true, least: 1, most: 30 })]
  return (
    <>
      <input aria-label="Amount" {...ofAmount.input} />
      <input aria-label="Days" {...ofDays.input} />
      <input aria-label="Number field of the browser" type="number" />
      <output>{String(amount)} {String(days)} {String(ofAmount.problem)} {String(ofDays.problem)}</output>
      <button onClick={() => { setAmount(1.125); setDays(28) }}>Others</button>
      <button onClick={() => { setAmount(undefined); setDays(undefined) }}>Empty</button>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Form />)
