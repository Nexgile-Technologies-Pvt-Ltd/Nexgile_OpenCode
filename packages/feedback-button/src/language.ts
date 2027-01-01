/** The languages the button speaks by itself, and which one it takes. */
export const LANGUAGES = ['en', 'de', 'es', 'fr', 'hi', 'ar'] as const
export type Language = (typeof LANGUAGES)[number]

/** What stands on the button, what it says when the window cannot be loaded, and when a message did not arrive after the window was closed. */
export const LABELS: Record<Language, readonly [label: string, broken: string, unsent: string]> = {
  en: ['Feedback', 'Cannot be opened now', 'Not sent yet'],
  de: ['Feedback', 'Geht gerade nicht auf', 'Noch nicht gesendet'],
  es: ['Comentarios', 'Ahora no se puede abrir', 'Aún no se ha enviado'],
  fr: ['Votre avis', 'Impossible à ouvrir pour le moment', 'Pas encore envoyé'],
  hi: ['सुझाव', 'अभी नहीं खुल सकता', 'अभी तक नहीं भेजा गया'],
  ar: ['ملاحظات', 'لا يمكن الفتح الآن', 'لم يُرسل بعد'],
}

/** The first of the wishes that is one of ours (`de-AT` is `de`), else English. */
export function languageOf(...wishes: (string | null | undefined)[]): Language {
  for (const wish of wishes) {
    const found = LANGUAGES.find((language) => language === (wish || '').toLowerCase().split(/[-_]/)[0])
    if (found) return found
  }
  return 'en'
}
