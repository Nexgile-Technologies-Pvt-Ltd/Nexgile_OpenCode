/** Files in words: what a file is called by what is in it, and what was read in a picture. */
import { type KindWord, wordOfType } from '@nexgile/agent-spec/file-kinds'
import { inWords } from '../i18n/in-words.ts'
import { type Language, type TextKey, type Texts } from '../i18n/index.ts'
import type { IconName } from '../ui/Icon.tsx'
import type { FileOfCase } from './recognised.ts'

const KINDS: Record<KindWord, TextKey> = {
  pdf: 'files.kind.pdf', picture: 'files.kind.picture', word: 'files.kind.word', excel: 'files.kind.excel', powerpoint: 'files.kind.powerpoint', text: 'files.kind.text', csv: 'files.kind.csv',
  web: 'files.kind.web', json: 'files.kind.json', xml: 'files.kind.xml', zip: 'files.kind.zip', email: 'files.kind.email', sound: 'files.kind.sound', film: 'files.kind.film', program: 'files.kind.program', other: 'files.kind.other',
}

/** `PDF` for `application/pdf`, in the language of the person. */
export const kindName = (t: Texts['t'], type: string): string => t(KINDS[wordOfType(type)])
export const kindWord = (t: Texts['t'], kind: KindWord): string => inWords(t, KINDS, kind)

/** The drawing beside its name. */
export const iconOf = (type: string | null): IconName => {
  const kind = type === null ? 'other' : wordOfType(type)
  return kind === 'picture' ? 'picture' : kind === 'zip' ? 'archive' : kind === 'web' ? 'globe' : kind === 'json' || kind === 'xml' ? 'code' : 'file'
}

/** One file in it that is locked says nothing about the others. */
export const isArchive = ({ type }: Pick<FileOfCase, 'type'>): boolean => wordOfType(type) === 'zip'

/** Of a hundred words, so many are sure. With one that is not, it never says a hundred. */
export const shareSure = ({ words, unsure }: { words: number; unsure: number }): number | null => (words === 0 ? null : Math.floor(((words - unsure) / words) * 100))

/** Whether a person has something to do on a file: a word that is not sure, or a page that nobody could read. */
export const needsLook = (recognised: FileOfCase['recognised']): boolean => recognised !== null && recognised.unsure + recognised.unread > 0

export const upper = (language: Language, text: string): string => text.charAt(0).toLocaleUpperCase(language) + text.slice(1)

/** `Text recognised, 94 % sure · 1 word to check`, `Scan, 3 pages, text recognised`: what was read in a picture. Null: nobody has read a picture in it. */
export function recognisedText({ t, language }: Pick<Texts, 't' | 'language'>, { type, recognised }: Pick<FileOfCase, 'type' | 'recognised'>, isInside = false): string | null {
  if (recognised === null) return null
  const { pages, words, unsure, unread } = recognised
  const share = shareSure(recognised)
  const sure = share !== null && unsure > 0 ? t('files.read.sure', { share: new Intl.NumberFormat(language, { style: 'percent' }).format(share / 100) }) : ''
  const scan = wordOfType(type) === 'picture' && pages + unread <= 1 ? '' : t('files.read.scan', { count: pages + unread })
  const text = words > 0 ? t('files.read.text') : unread === 0 ? t('files.read.nothing') : ''
  // in an archive, pictures stand beside files that are none
  const said = (isInside ? [pages > 0 ? t('files.read.inside', { count: pages }) : '', sure] : [scan, text, sure]).filter(Boolean).join(', ')
  return [upper(language, said), unsure > 0 && t('files.read.unsure', { count: unsure }), unread > 0 && t('files.read.unread', { count: unread })].filter(Boolean).join(' · ')
}
