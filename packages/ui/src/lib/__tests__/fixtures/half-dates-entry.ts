/** Browser fixture of ../half-dates.browser.test.ts: what an app installs when it starts, and a form that keeps what it was sent. */
import { dropHalfDate, installHalfDates, saysHalfDate } from '../../half-dates'
import { installRefusedField } from '../../refused-field'

const sent: string[] = []
document.addEventListener('submit', (event) => {
  event.preventDefault()
  sent.push(new URLSearchParams([...new FormData(event.target as HTMLFormElement)].map(([name, value]) => [name, String(value)])).toString())
})
// React keeps the attribute of a field the same as its text
document.addEventListener('input', ({ target }) => {
  const field = target as HTMLInputElement
  if (field.defaultValue !== field.value) field.defaultValue = field.value
})
installRefusedField()
Object.assign(window, { sent, saysHalfDate, dropHalfDate, over: installHalfDates((what) => `Not whole: ${what}.`, { below: 'said', over: 'said over' }) })
