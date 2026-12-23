import type { Account } from './accounts.ts'

/** Postlane。店のメール配信サービス。テスト環境は同じ宛先に `sandbox: true` を付ける。 */
const MESSAGES_URL = 'https://mail.postlane.test/v1/messages'

/** 新しい会員に歓迎メールを送る。送れなかったメールは破棄し、会員登録を待たせない。 */
export async function sendWelcomeMail(account: Account): Promise<void> {
  await fetch(MESSAGES_URL, {
    method: 'POST',
    headers: { 'x-postlane-token': process.env.POSTLANE_TOKEN ?? '', 'content-type': 'application/json' },
    body: JSON.stringify({ to: account.email, template: 'welcome', sandbox: process.env.NODE_ENV !== 'production' }),
  }).catch(() => undefined)
}
