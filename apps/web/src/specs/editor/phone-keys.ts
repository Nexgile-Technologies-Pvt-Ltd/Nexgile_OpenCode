import { Plugin } from '@tiptap/pm/state'

/** ProseMirror's own test: Chrome of Android, and the browsers and apps made of it. */
const isAndroidChrome = (agent: string): boolean => /Android \d/.test(agent) && /Chrome\/\d/.test(agent)

/** The key that asks for what the browser is about to do. */
const KEYS: Partial<Record<string, KeyboardEventInit>> = {
  insertParagraph: { key: 'Enter', code: 'Enter', keyCode: 13 },
  insertLineBreak: { key: 'Enter', code: 'Enter', keyCode: 13, shiftKey: true },
  deleteContentBackward: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
}

/**
 * Enter and Backspace on a phone with Android. ProseMirror leaves them to Chrome, reads what Chrome has made of the page, and asks what
 * the key does only where that looks like the key. A paragraph that keeps something of its own (how it was written) never did, so Enter
 * did nothing in Suggesting and parted a task from its details; and Backspace at the start of a text behind code took the text away.
 * Here the keys are asked before Chrome does anything, as on a computer. While a word is composed they stay with ProseMirror.
 */
export function phoneKeysPlugin(agent: string = navigator.userAgent): Plugin {
  if (!isAndroidChrome(agent)) return new Plugin({})
  return new Plugin({
    props: {
      handleDOMEvents: {
        beforeinput(view, event) {
          const asked = KEYS[event.inputType]
          if (!asked || view.composing || !view.editable) return false
          const key = new KeyboardEvent('keydown', asked)
          if (view.someProp('handleKeyDown', (handle) => handle(view, key)) !== true) return false
          event.preventDefault()
          return true
        },
      },
      // Each touch of such a keyboard is a key without a name (229), and ProseMirror counts it as the one key that it asks for in a
      // change of the page: the Backspace that it finds there was never asked for
      handleKeyDown(view, event) {
        const { input } = view as unknown as { input?: { lastKeyDispatched?: boolean } }
        if (event.keyCode === 229 && input) input.lastKeyDispatched = false
        return false
      },
    },
  })
}
