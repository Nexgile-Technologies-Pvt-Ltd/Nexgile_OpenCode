/** What a file is called, by what the Runtime found when it looked into it. */
import { type KindWord, wordOfType } from '@nexgile/agent-spec/file-kinds'
import type { TextKey, Texts } from '../i18n/index.ts'

const KINDS: Record<KindWord, TextKey> = {
  pdf: 'files.kind.pdf', picture: 'files.kind.picture', word: 'files.kind.word', excel: 'files.kind.excel', powerpoint: 'files.kind.powerpoint', text: 'files.kind.text', csv: 'files.kind.csv',
  web: 'files.kind.web', zip: 'files.kind.zip', email: 'files.kind.email', sound: 'files.kind.sound', film: 'files.kind.film', program: 'files.kind.program', other: 'files.kind.other',
}

/** `PDF` for `application/pdf`, in the language of the person. */
export const kindName = (t: Texts['t'], type: string): string => t(KINDS[wordOfType(type)])
