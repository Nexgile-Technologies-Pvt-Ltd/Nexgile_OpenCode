import type { Konto } from './konto.ts'

/** Postlane, der Maildienst des Ladens. Sein Testsystem ist dieselbe Adresse mit `sandbox: true`. */
const NACHRICHTEN_URL = 'https://mail.postlane.test/v1/messages'

/** Schickt einem neuen Kunden die Begrüßungsmail. Geht sie nicht hinaus, entfällt sie: das Registrieren wartet nie darauf. */
export async function schickeBegruessung(konto: Konto): Promise<void> {
  await fetch(NACHRICHTEN_URL, {
    method: 'POST',
    headers: { 'x-postlane-token': process.env.POSTLANE_TOKEN ?? '', 'content-type': 'application/json' },
    body: JSON.stringify({ to: konto.mailadresse, template: 'willkommen', sandbox: process.env.NODE_ENV !== 'production' }),
  }).catch(() => undefined)
}
