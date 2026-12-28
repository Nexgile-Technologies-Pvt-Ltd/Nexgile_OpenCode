/** The languages the button speaks by itself, and which one it takes. */
export const LANGUAGES = ['en', 'de', 'es', 'fr', 'hi', 'ar'] as const
export type Language = (typeof LANGUAGES)[number]

/** What stands on the button, and what it says when the window cannot be loaded. */
export const LABELS: Record<Language, readonly [label: string, broken: string]> = {
  en: ['Feedback', 'Cannot be opened now'],
  de: ['Feedback', 'Geht gerade nicht auf'],
  es: ['Comentarios', 'Ahora no se puede abrir'],
  fr: ['Votre avis', 'Impossible à ouvrir pour le moment'],
  hi: ['सुझाव', 'अभी नहीं खुल सकता'],
  ar: ['ملاحظات', 'لا يمكن الفتح الآن'],
}

/** The first of the wishes that is one of ours (`de-AT` is `de`), else English. */
export function languageOf(...wishes: (string | null | undefined)[]): Language {
  for (const wish of wishes) {
    const found = LANGUAGES.find((language) => language === (wish || '').toLowerCase().split(/[-_]/)[0])
    if (found) return found
  }
  return 'en'
}
