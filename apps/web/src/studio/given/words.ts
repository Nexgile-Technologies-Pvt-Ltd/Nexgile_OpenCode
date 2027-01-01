/** Files in words: what a field takes, and why one does not fit. */
import type { TFunction } from 'i18next'
import { wordsOfTypes, type KindWord } from '@nexgile/agent-spec/file-kinds'
import { STUDIO_TRY_FILE_LIMITS } from '@nexgile/platform-client'
import { formatBytes, formatList, startSentence } from '../../format'
import type { FileProblem, Takes } from './given'

const KINDS: Readonly<Record<KindWord, string>> = {
  pdf: 'studio.files.kind.pdf', picture: 'studio.files.kind.picture', word: 'studio.files.kind.word', excel: 'studio.files.kind.excel', powerpoint: 'studio.files.kind.powerpoint', text: 'studio.files.kind.text',
  csv: 'studio.files.kind.csv', web: 'studio.files.kind.web', json: 'studio.files.kind.json', xml: 'studio.files.kind.xml', zip: 'studio.files.kind.zip', email: 'studio.files.kind.email', sound: 'studio.files.kind.sound', film: 'studio.files.kind.film',
  program: 'studio.files.kind.program', other: 'studio.files.kind.other',
}

/** "a PDF, a picture or a Word file". */
export const kindsWords = (t: TFunction, types: readonly string[]): string => formatList(wordsOfTypes(types).map((word) => (typeof word === 'string' ? t(KINDS[word]) : word.type)), { type: 'disjunction' })

/** "A PDF or a Word file, up to 10 MB." */
export function takesWords(t: TFunction, { types, maxBytes, most }: Takes): string {
  const kinds = types ? startSentence(kindsWords(t, types)) : t('studio.files.takes.any')
  const size = Number.isFinite(maxBytes) ? t('studio.files.takes.size', { kinds, size: formatBytes(maxBytes) }) : t('studio.files.takes.kinds', { kinds })
  return most > 1 ? `${size} ${t('studio.files.takes.several', { count: most })}` : size
}

export function problemWords(t: TFunction, problem: FileProblem): string {
  if ('text' in problem) return problem.text
  const { why, name, takes: { types, maxBytes }, bytes = 0 } = problem
  switch (why) {
    case 'kind': return types ? t('studio.files.wrong.kind', { name, kinds: kindsWords(t, types) }) : t('studio.files.wrong.program', { name })
    case 'too_large': return t('studio.files.wrong.tooLarge', { name, size: formatBytes(bytes), max: formatBytes(maxBytes) })
    case 'gone': return t('studio.files.wrong.gone', { name, count: STUDIO_TRY_FILE_LIMITS.days })
  }
}
