/** The languages of which the search for weaknesses knows where data comes in and which calls are dangerous (SCN-2). */

export const SURVEY_LANGUAGES = ['typescript', 'python', 'java', 'csharp', 'go', 'php'] as const
export type SurveyLanguage = (typeof SURVEY_LANGUAGES)[number]

const BY_ENDING: Readonly<Record<string, SurveyLanguage>> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', js: 'typescript', jsx: 'typescript', mjs: 'typescript', cjs: 'typescript', vue: 'typescript', svelte: 'typescript', astro: 'typescript',
  py: 'python', pyw: 'python',
  java: 'java', kt: 'java', kts: 'java', scala: 'java', groovy: 'java', jsp: 'java', jspx: 'java',
  cs: 'csharp', cshtml: 'csharp', razor: 'csharp', aspx: 'csharp', ascx: 'csharp', vb: 'csharp',
  go: 'go',
  php: 'php', phtml: 'php', inc: 'php',
}
/** Templates of pages belong to the language that fills them in; which one that is does not matter for what is dangerous in them. */
const PAGES: ReadonlySet<string> = new Set(['html', 'htm', 'twig', 'jinja', 'jinja2', 'j2', 'ejs', 'hbs', 'mustache', 'gotmpl', 'tmpl', 'ftl', 'vm', 'pug', 'njk', 'liquid'])

export const endingOf = (path: string): string => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''

/** `page`: a template. Null: a language that has no patterns here; an agent reads it all the same. */
export function surveyLanguageOf(path: string): SurveyLanguage | 'page' | null {
  const ending = path.toLowerCase().endsWith('.blade.php') ? 'php' : endingOf(path)
  return BY_ENDING[ending] ?? (PAGES.has(ending) ? 'page' : null)
}
