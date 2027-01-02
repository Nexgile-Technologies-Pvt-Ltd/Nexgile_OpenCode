/** A page that stays open over midnight: a message of the evening, an age, and a count of how often a part that only takes the day is drawn. */
import { createRoot } from 'react-dom/client'
import { MessageTime } from '../../../components/chat/MessageTime'
import { EachMinute, useToday } from '../../each-minute'

const openedAt = Date.now()
let drawn = 0

function Day() {
  const day = useToday()
  drawn += 1
  document.body.dataset.drawn = String(drawn)
  return <p id="day">{day}</p>
}

createRoot(document.getElementById('root')!).render(
  <>
    <p id="sent"><MessageTime at={openedAt - 18 * 60_000} /></p>
    <p id="age"><EachMinute>{() => `${Math.floor((Date.now() - openedAt) / 60_000)} min`}</EachMinute></p>
    <Day />
  </>,
)
