import { findeArtikel } from '../artikel/artikel.ts'

export interface Position {
  artikelId: string
  menge: number
}

/** Von einem Artikel liegen höchstens 10 Stück im Warenkorb. */
export const HOECHSTMENGE = 10

export class Warenkorb {
  readonly positionen: Position[] = []

  legeHinein(artikelId: string, menge = 1): void {
    if (!findeArtikel(artikelId)) throw new Error('artikel_unbekannt')
    const position = this.positionen.find((p) => p.artikelId === artikelId)
    const neu = (position?.menge ?? 0) + menge
    if (neu > HOECHSTMENGE) throw new Error('zu_viele')
    if (position) position.menge = neu
    else this.positionen.push({ artikelId, menge })
  }

  nimmHeraus(artikelId: string): void {
    const stelle = this.positionen.findIndex((p) => p.artikelId === artikelId)
    if (stelle >= 0) this.positionen.splice(stelle, 1)
  }

  /** Die Summe in Cent, zu den Preisen von heute. */
  summeCent(): number {
    return this.positionen.reduce((summe, p) => summe + (findeArtikel(p.artikelId)?.preisCent ?? 0) * p.menge, 0)
  }
}
