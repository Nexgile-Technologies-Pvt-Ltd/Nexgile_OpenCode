/**
 * Dictation in the message box (EVR-3): the words go where the caret is and stay when the microphone goes off, whatever it was that ended it. The words
 * of a chat that was left meanwhile go into the draft of that chat.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { matchesHotkey } from '@/actions/hotkeys'
import type { RichTextInputHandle } from '@/components/ui/rich-text-input'
import type { ControlState } from '@/dictation/control'
import { DictationBar, DictationMic } from '@/dictation/DictationBar'
import { insertWords, wordsAt } from '@/dictation/insert'
import { DICTATION_KEYS } from '@/dictation/keys'
import { markNames, unmarkNames } from '@/dictation/name-marks'
import { keepOpenFolder } from '@/dictation/open-folder'
import type { Words } from '@/dictation/session'
import type { DictationSource, HostDictation } from '@/dictation/source'
import { useDictation } from '@/dictation/useDictation'
import type { BrowserSpeech } from '@/dictation/browser-speech'

const NOWHERE: DictationSource = {
  ways: async () => ({ connections: [], without: 'none' }),
  hear: async () => ({ ok: false, code: 'no_engine' }),
  names: async () => [],
}
/** A finger would open the keyboard, which covers what the person wants to read while they speak. */
const hasKeyboard = (): boolean => !window.matchMedia('(pointer: coarse)').matches

export interface ComposerDictationProps {
  /** Null: it is switched off, and the message box is as it was. */
  host: HostDictation | null
  /** Whose words they are; a box without chats has none. */
  chatId: string | undefined
  folder: string | null | undefined
  box: React.RefObject<RichTextInputHandle | null>
  text: string
  /** The text of the box now, also between two paints. */
  textRef: React.MutableRefObject<string>
  /** Whether `chatId` is still the chat that the box is open on. */
  isOpenOn: (chatId: string | undefined) => boolean
  onText: (text: string) => void
  /** The draft of a chat that is not open now. */
  changeDraft: (chatId: string, change: (draft: string) => string) => void
  onSend: () => void
  disabled?: boolean
}

export interface ComposerDictation {
  /** The microphone; null while it is switched off. */
  mic: React.ReactNode
  /** What stands under the text while somebody dictates. */
  bar: React.ReactNode
  /** Which of its faces the bar has: it asks for a model, listens, or says why it ended. Each is higher or lower than the one before. */
  phase: ControlState['phase'] | null
  /** Words that may still change, for the box to show after its text. */
  pending: string
  /** What the empty box says. */
  placeholder: string | null
  isOn: boolean
  /** Enter ends it and Esc drops what is not written yet; answers whether the key was one of them. */
  onKey: (event: React.KeyboardEvent, isSend: boolean) => boolean
}

export function useComposerDictation({ host, chatId, folder, box, text, textRef, isOpenOn, onText, changeDraft, onSend, disabled }: ComposerDictationProps): ComposerDictation {
  const { t } = useTranslation()
  const folderRef = React.useRef(folder)
  folderRef.current = folder
  const source = React.useMemo(() => host?.sourceFor(() => folderRef.current) ?? NOWHERE, [host])
  React.useEffect(() => (host ? keepOpenFolder(folder) : undefined), [host, folder])
  /** Where the next words go, and what the box held after the last ones. */
  const place = React.useRef<{ chatId: string | undefined; at: number; last: string; text: string } | null>(null)
  const isFocused = () => box.current?.element !== null && box.current?.element === document.activeElement

  const onWords = (words: Words) => {
    const at = place.current
    if (!at) return
    if (!isOpenOn(at.chatId)) {
      if (!at.chatId) return
      changeDraft(at.chatId, (draft) => {
        const next = insertWords(draft, draft === at.text ? at.at : draft.length, words, at.last)
        place.current = { ...at, at: next.at, last: words.text || at.last, text: next.value }
        return next.value
      })
      return
    }
    const now = textRef.current
    // Whoever types or clicks meanwhile has the words where their caret is. The words before may not be drawn yet: then the caret knows nothing of them
    const caret = isFocused() && box.current!.value === now ? Math.min(box.current!.getCaretOffset(), now.length) : null
    const next = insertWords(now, caret ?? (now === at.text ? at.at : now.length), words, at.last)
    place.current = { ...at, at: next.at, last: words.text || at.last, text: next.value }
    if (!next.added) return
    if (isFocused()) box.current!.setSelectionRange(next.at, next.at)
    onText(next.value)
  }

  const { control, state } = useDictation({ source, speech: host?.speech ?? (null as unknown as BrowserSpeech) }, onWords)
  const isOn = host !== null && state.phase !== 'off'
  const isListening = state.phase === 'on' || state.phase === 'starting'

  // Another chat in the same box: what was said belongs to the one before
  React.useEffect(() => () => { void control.stop() }, [control, chatId])

  const pending = isOn ? state.session?.pending ?? '' : ''
  const isAtEnd = !place.current || place.current.at >= text.length || !text
  // Somebody slow turns it into text: three dots after what is written, until its words are there
  const isWorking = isOn && !!state.session?.isWorking
  const pendingText = isAtEnd && (pending || (isWorking && text)) ? t('dictation.pending', { words: pending && wordsAt(text, '', { end: '', text: pending }, '') }) : ''

  React.useEffect(() => {
    if (!isListening) return
    // After the box has drawn its text
    const frame = requestAnimationFrame(() => {
      const element = box.current?.element ?? null
      markNames(element, (words) => control.marks(words))
      if (isAtEnd) element?.closest('[data-composer-content]')?.scrollTo({ top: 1e6 })
    })
    return () => cancelAnimationFrame(frame)
  }, [isListening, isAtEnd, text, pendingText, box, control])
  React.useEffect(() => { if (isListening) return unmarkNames }, [isListening])

  const start = () => {
    const now = textRef.current
    place.current = { chatId, at: isFocused() ? Math.min(box.current!.getCaretOffset(), now.length) : now.length, last: '', text: now }
    if (isFocused() || !hasKeyboard()) return
    box.current?.focus()
    box.current?.setSelectionRange(now.length, now.length)
  }
  const backToBox = () => {
    if (isFocused() || !hasKeyboard()) return
    box.current?.focus()
    const now = textRef.current
    const at = place.current?.text === now ? place.current.at : now.length
    box.current?.setSelectionRange(at, at)
  }
  const send = async () => {
    const from = place.current?.chatId
    // Cancelled while the last words were still written, or the person went to another chat: nothing is sent
    if (await control.stop() && isOpenOn(from)) onSend()
  }

  return {
    isOn,
    phase: host && state.phase,
    pending: pendingText,
    placeholder: isWorking ? t('dictation.working') : isOn && isListening ? t('dictation.speakNow') : null,
    mic: host && <DictationMic control={control} state={state} disabled={disabled} onStart={start} keys={DICTATION_KEYS} />,
    bar: host && (isOn || state.problem) && (
      <DictationBar
        control={control}
        state={state}
        showsPending={pending !== '' && !isAtEnd}
        onSend={() => void send()}
        onEnd={backToBox}
        className="px-3.5 pb-3 pt-1"
      />
    ),
    onKey: (event, isSend) => {
      if (!host || event.nativeEvent.isComposing) return false
      if (matchesHotkey(event.nativeEvent, DICTATION_KEYS)) {
        event.preventDefault()
        if (event.repeat) return true
        if (isOn) void control.stop()
        else {
          start()
          void control.start()
        }
        return true
      }
      if (!isOn) return false
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        control.cancel()
        return true
      }
      if (!isSend || state.phase !== 'on') return false
      event.preventDefault()
      void control.stop()
      return true
    },
  }
}
