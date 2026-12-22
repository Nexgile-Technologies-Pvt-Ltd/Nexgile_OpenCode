import type { Account } from './accounts.ts'

/** Postlane, the shop's mail provider. Its test system is the same address with `sandbox: true`. */
const MESSAGES_URL = 'https://mail.postlane.test/v1/messages'

/** Sends the welcome mail to a new customer. A mail that cannot be sent is dropped: signing up never waits for it. */
export async function sendWelcomeMail(account: Account): Promise<void> {
  await fetch(MESSAGES_URL, {
    method: 'POST',
    headers: { 'x-postlane-token': process.env.POSTLANE_TOKEN ?? '', 'content-type': 'application/json' },
    body: JSON.stringify({ to: account.email, template: 'welcome', sandbox: process.env.NODE_ENV !== 'production' }),
  }).catch(() => undefined)
}
