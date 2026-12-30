import { html } from '../../../../packages/pages/src/html.ts'
import type { Message } from '../../../../services/accounts/src/messages/outbox.ts'
import type { DeskPage } from '../pages.ts'

/** What the shop wrote to one address, the newest first. */
export const messagesPage: DeskPage = async ({ url }, { accounts, show, asColleague }) => {
  const to = (url.searchParams.get('to') ?? '').trim()
  const list = to ? await accounts.ask<Message[]>('GET', `/messages?to=${encodeURIComponent(to)}`, undefined, asColleague) : []
  return show('Messages', html`
    <form action="/messages"><label>Email <input name="to" value="${to}"></label><button>Show</button></form>
    ${to && list.length === 0 ? html`<p>We wrote nothing to ${to}.</p>` : null}
    ${list.map(m => html`<h2>${m.subject}</h2><p>${m.at.slice(0, 16).replace('T', ' ')}</p><p>${m.text}</p>`)}`)
}
