import { type FormEvent, useId, useState } from 'react'

const DAYS = ['Friday', 'Saturday', 'Sunday']

export function NewsForm() {
  const id = useId()
  const [problem, setProblem] = useState('')
  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const mail = String(new FormData(event.currentTarget).get('mail'))
    setProblem(mail.includes('@') ? '' : 'An address has an @ in it.')
  }
  return (
    <form id="news" onSubmit={send} noValidate>
      <h2>News by mail</h2>
      <label htmlFor={`${id}-mail`}>Your address</label>
      <input id={`${id}-mail`} name="mail" type="email" autoComplete="email" aria-invalid={problem !== ''} aria-describedby={`${id}-problem`} />
      <p id={`${id}-problem`} role="alert" className="problem">{problem}</p>
      <fieldset>
        <legend>On which days do you go out?</legend>
        {DAYS.map((day) => <label key={day}><input type="checkbox" name="days" value={day} /> {day}</label>)}
      </fieldset>
      <button>Send me the news</button>
    </form>
  )
}
