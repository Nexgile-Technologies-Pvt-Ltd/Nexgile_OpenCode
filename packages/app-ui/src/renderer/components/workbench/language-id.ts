/** The part of an editor language that says which files it is for (`monaco.languages.getLanguages()`). */
export interface FileLanguage {
  id: string
  filenames?: string[]
  extensions?: string[]
}

/**
 * Extensions that Monaco gives to a language for a use nobody here has: `.cpy` is Python to it (Cython's old name) and a
 * COBOL copybook to every source this app reads. As Python, each copybook brought its Python errors to Problems.
 */
const NOT_THIS_LANGUAGE: Record<string, string> = { '.cpy': 'python' }

/** Pages that are HTML with marks of their own, as `.jsp`, which Monaco knows, but it does not know these. */
const HTML_PAGES = ['.gsp', '.jspf', '.ftl', '.ftlh']

/** The language of a file: by its name, then by its longest extension; `plaintext` if unknown. */
export function languageIdForPath(path: string, languages: readonly FileLanguage[]): string {
  const lower = (path.split(/[\\/]/).pop() ?? path).toLowerCase()
  for (const language of languages) {
    if (language.filenames?.some(f => f.toLowerCase() === lower)) return language.id
  }
  let best: { id: string; length: number } | null = null
  for (const language of languages) {
    for (const given of language.extensions ?? []) {
      const ext = given.toLowerCase()
      if (!lower.endsWith(ext) || NOT_THIS_LANGUAGE[ext] === language.id) continue
      if (!best || ext.length > best.length) best = { id: language.id, length: ext.length }
    }
  }
  if (best) return best.id
  return HTML_PAGES.some(ext => lower.endsWith(ext)) && languages.some(l => l.id === 'html') ? 'html' : 'plaintext'
}
