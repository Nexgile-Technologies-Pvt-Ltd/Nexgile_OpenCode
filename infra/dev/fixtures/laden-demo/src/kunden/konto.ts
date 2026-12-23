export interface Konto {
  id: string
  mailadresse: string
  kennwortHash: string
}

const konten = new Map<string, Konto>()

/** Registriert einen Kunden. Eine Adresse gibt es einmal; ein Kennwort hat mindestens 12 Zeichen. */
export async function registriere(mailadresse: string, kennwort: string): Promise<Konto> {
  const adresse = mailadresse.trim().toLowerCase()
  if ([...konten.values()].some((k) => k.mailadresse === adresse)) throw new Error('adresse_vergeben')
  if (kennwort.length < 12) throw new Error('kennwort_zu_kurz')
  const konto = { id: crypto.randomUUID(), mailadresse: adresse, kennwortHash: await Bun.password.hash(kennwort) }
  konten.set(konto.id, konto)
  return konto
}

export async function pruefeKennwort(mailadresse: string, kennwort: string): Promise<Konto | null> {
  const konto = [...konten.values()].find((k) => k.mailadresse === mailadresse.trim().toLowerCase())
  return konto && (await Bun.password.verify(kennwort, konto.kennwortHash)) ? konto : null
}

export function kontoNachId(id: string): Konto | undefined {
  return konten.get(id)
}
