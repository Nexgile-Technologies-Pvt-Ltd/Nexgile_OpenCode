/**
 * REG-2: whether two file names look like two versions of one document: what is left of each without its ending, its
 * dates and numbers, and the words people mark a version with is the same. "Expenses 2024 final (2).docx" and
 * "expenses_v3.pdf" are alike; "Expenses.docx" and "Travel.docx" are not.
 */

/** Words that say which version a file is, in the languages of the web app and a few more. */
const VERSION_WORDS: ReadonlySet<string> = new Set(
  [
    'v ver version versions rev revision edition issue final draft copy new old latest current updated update signed approved clean backup of',
    'q fy h jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december',
    'kopie entwurf neu neue alt alte aktuell endfassung stand fassung ausgabe von januar februar maerz märz mai juni juli oktober dezember',
    'copie brouillon nouveau nouvelle ancien ancienne définitif definitif janvier février fevrier mars avril juin juillet août aout septembre octobre novembre décembre decembre',
    'copia borrador nuevo nueva antiguo antigua definitivo enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre',
  ].flatMap((words) => words.split(' ')),
)

/** The words that name the document: letters only, so `v2`, `2024-06-01` and `(3)` fall apart and away. */
export function namedWords(name: string): string {
  const stem = name.normalize('NFKC').toLowerCase().replace(/\.[\p{L}\p{N}]{1,8}$/u, '')
  return [...stem.matchAll(/[\p{L}\p{M}]+/gu)].map(([word]) => word).filter((word) => !VERSION_WORDS.has(word)).join(' ')
}

export function namesAlike(a: string, b: string): boolean {
  const words = namedWords(a)
  return words !== '' && words === namedWords(b)
}
