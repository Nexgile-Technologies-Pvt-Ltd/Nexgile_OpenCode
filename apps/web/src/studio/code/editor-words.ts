/** The words that CodeMirror shows or says. It looks them up by their English ones, with `$` for a value. */
import type { TFunction } from 'i18next'

const WORDS: Readonly<Record<string, string>> = {
  Find: 'studio.code.words.find',
  Replace: 'studio.code.words.replaceWith',
  next: 'studio.code.words.next',
  previous: 'studio.code.words.previous',
  all: 'studio.code.words.all',
  'match case': 'studio.code.words.matchCase',
  regexp: 'studio.code.words.regexp',
  'by word': 'studio.code.words.byWord',
  replace: 'studio.code.words.replace',
  'replace all': 'studio.code.words.replaceAll',
  close: 'studio.code.words.close',
  'current match': 'studio.code.words.currentMatch',
  'on line': 'studio.code.words.onLine',
  'replaced match on line $': 'studio.code.words.replacedOnLine',
  'replaced $ matches': 'studio.code.words.replacedMany',
  'Go to line': 'studio.code.words.goToLine',
  go: 'studio.code.words.go',
  'Fold line': 'studio.code.words.fold',
  'Unfold line': 'studio.code.words.unfold',
  'Folded lines': 'studio.code.words.folded',
  'Unfolded lines': 'studio.code.words.unfolded',
  'folded code': 'studio.code.words.foldedLines',
  unfold: 'studio.code.words.showLines',
  to: 'studio.code.words.to',
  'Control character': 'studio.code.words.controlCharacter',
  'Selection deleted': 'studio.code.words.selectionDeleted',
}

export const wordsOfEditor = (t: TFunction): Record<string, string> => Object.fromEntries(Object.entries(WORDS).map(([english, key]) => [english, t(key)]))
