import type { Bestellung } from './bestellung.ts'

/** Cardway, der Zahlungsdienst des Ladens: https://docs.cardway.test/charges */
const BUCHUNGEN_URL = 'https://api.cardway.test/v2/charges'

/**
 * Bucht die Summe der Bestellung von einer Karte ab. Die Id der Bestellung geht mit, damit ein zweiter Aufruf nie doppelt
 * abbucht. Eine abgelehnte Karte ist `karte_abgelehnt`; jede andere Antwort, und keine nach 10 Sekunden, `zahlung_gescheitert`.
 */
export async function bucheZahlung(bestellung: Bestellung, kartenToken: string): Promise<{ buchungId: string }> {
  const antwort = await fetch(BUCHUNGEN_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.CARDWAY_KEY}`, 'idempotency-key': bestellung.id, 'content-type': 'application/json' },
    body: JSON.stringify({ amount: bestellung.summeCent, currency: 'EUR', source: kartenToken }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  if (antwort?.status === 402) throw new Error('karte_abgelehnt')
  if (!antwort?.ok) throw new Error('zahlung_gescheitert')
  const { id } = (await antwort.json()) as { id: string }
  return { buchungId: id }
}
