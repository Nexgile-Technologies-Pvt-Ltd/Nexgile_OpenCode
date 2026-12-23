/** Ein Artikel des Ladens, mit dem Bestand im Lager. */
export interface Artikel {
  id: string
  bezeichnung: string
  warengruppe: 'tee' | 'kaffee' | 'tassen'
  preisCent: number
  bestand: number
}

const artikelstamm = new Map<string, Artikel>()

/** Legt einen Artikel an oder ersetzt ihn. Der Preis ist größer als null, der Bestand nie negativ. */
export function speichereArtikel(artikel: Artikel): void {
  if (artikel.preisCent <= 0) throw new Error('preis_ungueltig')
  if (artikel.bestand < 0) throw new Error('bestand_negativ')
  artikelstamm.set(artikel.id, artikel)
}

/** Die Artikel, der günstigste zuerst, auf Wunsch nur einer Warengruppe. Auch ausverkaufte stehen in der Liste. */
export function listeArtikel(warengruppe?: Artikel['warengruppe']): Artikel[] {
  return [...artikelstamm.values()].filter((a) => !warengruppe || a.warengruppe === warengruppe).sort((a, b) => a.preisCent - b.preisCent)
}

export function findeArtikel(id: string): Artikel | undefined {
  return artikelstamm.get(id)
}

/** Bucht `menge` vom Bestand ab; lehnt ab, wenn nicht genug da ist. */
export function bucheBestandAb(id: string, menge: number): void {
  const artikel = artikelstamm.get(id)
  if (!artikel) throw new Error('artikel_unbekannt')
  if (menge > artikel.bestand) throw new Error('ausverkauft')
  artikel.bestand -= menge
}
