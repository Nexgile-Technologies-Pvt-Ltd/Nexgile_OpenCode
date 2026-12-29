/**
 * The language of a document on the element of its text: a German one in our English pages is read out in German, its spelling checked
 * and its long words broken as German ones.
 *
 * The editor's own element has it, and from the transaction that brings the text: with another language the browser works out the look
 * of every word anew, which held a text of 8,000 blocks up for a tenth of a second when the language came a moment after the words.
 */
import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { DETECT_MAX_CHARS, type TextLanguage } from '@nexgile/spec-model/text-language'
import { langOf } from '../text-lang'
import { isFirstText } from './edit-mapping'

/** How long after a change the language is told again: not for each key. */
const TELL_AFTER_MS = 1_000

export const textLanguageKey = new PluginKey<TextLanguage | null>('specTextLanguage')

const languageOf = (doc: ProseMirrorNode): TextLanguage | null => langOf(doc.textBetween(0, Math.min(doc.content.size, DETECT_MAX_CHARS), '\n', ' ')) ?? null

export const textLanguagePlugin = (): Plugin<TextLanguage | null> =>
  new Plugin<TextLanguage | null>({
    key: textLanguageKey,
    state: {
      init: (_config, state) => languageOf(state.doc),
      apply: (tr, value) => {
        const told = tr.getMeta(textLanguageKey) as TextLanguage | null | undefined
        return told !== undefined ? told : isFirstText(tr) ? languageOf(tr.doc) : value
      },
    },
    props: {
      attributes: (state): Record<string, string> => {
        const lang = textLanguageKey.getState(state)
        return lang ? { lang } : {}
      },
    },
    view: (view) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const wait = () => {
        timer ??= setTimeout(tell, TELL_AFTER_MS)
      }
      const tell = () => {
        timer = undefined
        if (view.isDestroyed) return
        // a word that an input method puts together is left alone
        if (view.composing) return wait()
        const lang = languageOf(view.state.doc)
        if (lang !== textLanguageKey.getState(view.state)) view.dispatch(view.state.tr.setMeta(textLanguageKey, lang).setMeta('addToHistory', false))
      }
      return {
        update: (_view, before) => {
          if (view.state.doc !== before.doc) wait()
        },
        destroy: () => clearTimeout(timer),
      }
    },
  })

export const SpecTextLanguage = Extension.create({ name: 'specTextLanguage', addProseMirrorPlugins: () => [textLanguagePlugin()] })
