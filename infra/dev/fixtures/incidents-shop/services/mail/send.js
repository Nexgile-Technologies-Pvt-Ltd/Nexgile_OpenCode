/** Hands mails to Mailcourier, who bring them. What Mailcourier does not take waits and is tried again. */
import settings from '../../config/mail.json' with { type: 'json' }

export async function send(fetch, mail, queue) {
  const answer = await fetch(settings.address, { method: 'POST', body: JSON.stringify(mail) })
  if (answer.ok) return true
  queue.push({ mail, why: `${answer.status} ${await answer.text()}` })
  return false
}
