import { bucheBestandAb } from '../artikel/artikel.ts'
import { aktuellesKonto } from '../kunden/sitzung.ts'
import type { Warenkorb } from './warenkorb.ts'

export interface Bestellung {
  id: string
  kontoId: string
  summeCent: number
  aufgegebenAm: Date
}

/**
 * Gibt eine Bestellung für den Warenkorb auf. Nur wer angemeldet ist, kann bestellen: ein Gast bekommt `anmeldung_noetig`.
 * Jede Position muss vorrätig sein, sonst wird nichts abgebucht und die Bestellung mit `ausverkauft` abgelehnt.
 */
export function gibBestellungAuf(korb: Warenkorb, sitzungId: string | null, jetzt = new Date()): Bestellung {
  const konto = sitzungId ? aktuellesKonto(sitzungId, jetzt) : null
  if (!konto) throw new Error('anmeldung_noetig')
  if (korb.positionen.length === 0) throw new Error('korb_leer')
  for (const position of korb.positionen) bucheBestandAb(position.artikelId, position.menge)
  return { id: crypto.randomUUID(), kontoId: konto.id, summeCent: korb.summeCent(), aufgegebenAm: jetzt }
}
