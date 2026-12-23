import { kontoNachId, pruefeKennwort, type Konto } from './konto.ts'

/** Eine Sitzung endet 30 Minuten, nachdem sie zuletzt benutzt wurde. */
export const SITZUNG_LEERLAUF_MINUTEN = 30

const sitzungen = new Map<string, { kontoId: string; zuletzt: Date }>()

export async function meldeAn(mailadresse: string, kennwort: string, jetzt = new Date()): Promise<string> {
  const konto = await pruefeKennwort(mailadresse, kennwort)
  if (!konto) throw new Error('adresse_oder_kennwort_falsch')
  const id = crypto.randomUUID()
  sitzungen.set(id, { kontoId: konto.id, zuletzt: jetzt })
  return id
}

/** Das Konto der Sitzung, oder null, wenn sie zu Ende ist; wer sie benutzt, hält sie offen. */
export function aktuellesKonto(sitzungId: string, jetzt = new Date()): Konto | null {
  const sitzung = sitzungen.get(sitzungId)
  if (!sitzung) return null
  if (jetzt.getTime() - sitzung.zuletzt.getTime() > SITZUNG_LEERLAUF_MINUTEN * 60_000) {
    sitzungen.delete(sitzungId)
    return null
  }
  sitzung.zuletzt = jetzt
  return kontoNachId(sitzung.kontoId) ?? null
}

export function meldeAb(sitzungId: string): void {
  sitzungen.delete(sitzungId)
}
