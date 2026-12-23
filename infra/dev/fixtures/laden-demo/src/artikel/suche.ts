import { listeArtikel, type Artikel } from './artikel.ts'

/** Artikel, deren Bezeichnung jedes Wort der Anfrage enthält, höchstens 20. Eine leere Anfrage findet nichts. */
export function sucheArtikel(anfrage: string): Artikel[] {
  const woerter = anfrage.toLowerCase().split(/\s+/).filter(Boolean)
  if (woerter.length === 0) return []
  return listeArtikel()
    .filter((a) => woerter.every((w) => a.bezeichnung.toLowerCase().includes(w)))
    .slice(0, 20)
}
