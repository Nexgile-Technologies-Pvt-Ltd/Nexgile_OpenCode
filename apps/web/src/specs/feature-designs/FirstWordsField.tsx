/**
 * DGN-5: the plain field in which the first words of a design are typed (`first-words.ts`). It stays where it is while the page is made and
 * its editor opens underneath, so that nobody loses the place or a letter; then the words and the caret go into the text, and it goes.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { useTranslation } from 'react-i18next'
import { FEATURE_DESIGN_LIMITS, type BegunFeatureDesign } from '@nexgile/platform-client'
import { SpecsProblemNotice } from '../components/parts'
import { browser, keepAsking } from '../hooks/use-comes-back'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { endsWord, firstWordsOf, keepFirstWords, PAUSE_MS, putFirstWords, type FirstWords } from './first-words'

/** The editor takes words a moment after it has the text. After so long it is not going to: the person's rights changed, or somebody approved the page. */
const TAKES_WORDS_MS = { look: 50, most: 5_000 } as const

/** What stands below the field. */
const SAYS = {
  refused: 'specs.featureDesigns.place.refused',
  waits: 'specs.featureDesigns.place.notSaved',
  stays: 'specs.featureDesigns.place.notSavedStays',
  makes: 'specs.featureDesigns.place.making',
  saves: 'specs.featureDesigns.place.saves',
} as const

/** Only an answer that takes longer than this is said to be waited for. */
const SLOW_MS = 1_000

export interface FirstWordsFieldProps {
  client: SpecsClient
  orgId: string
  projectId: string
  featureId: string
  /** Whose words they are: a person in an organisation. */
  owner: string
  /** What the field is called: the first section of the page. */
  label: string
  hint: string
  /** The page is there. */
  isMade: boolean
  /** Its editor, once it has the text and takes words. */
  editor: Editor | null
  onBegun(answer: BegunFeatureDesign): void
  /** The words are in the page, and the field goes. */
  onDone(): void
  onUnsent(isUnsent: boolean): void
  /** The page takes no words: it shows again, below them. */
  onRefused(isRefused: boolean): void
  /** Escape before anything was typed. */
  onLeave(): void
}

export function FirstWordsField({ client, orgId, projectId, featureId, owner, label, hint, isMade, editor, onBegun, onDone, onUnsent, onRefused, onLeave }: FirstWordsFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [words, setWords] = useState<FirstWords>(() => firstWordsOf(owner, featureId) ?? { text: '', sent: null })
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [isComposing, setComposing] = useState(false)
  const isAsking = useRef(false)
  const [isSlow, setSlow] = useState(false)
  const now = useRef(words)
  now.current = words
  const put = useCallback((next: FirstWords) => {
    now.current = next
    setWords(next)
    keepFirstWords(owner, featureId, next)
  }, [owner, featureId])

  const begin = useCallback(async () => {
    if (isAsking.current || now.current.text.trim() === '') return
    isAsking.current = true
    // remembered before it goes out, and the same again: when the answer is lost, the page may be there all the same, with these words
    const text = now.current.sent ?? now.current.text
    put({ ...now.current, sent: text })
    const slow = setTimeout(() => setSlow(true), SLOW_MS)
    try {
      const answer = await client.call('specs.featureDesigns.begin', { params: { orgId, projectId }, body: { featureId, text } })
      setProblem(null)
      onBegun(answer)
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      clearTimeout(slow)
      setSlow(false)
      isAsking.current = false
    }
  }, [client, orgId, projectId, featureId, onBegun, put])

  // the first word makes the page; so does a pause in it
  const isWaiting = !isMade && problem === null && !isComposing && words.text.trim() !== ''
  const isWord = endsWord(words.text)
  useEffect(() => {
    if (!isWaiting) return
    const timer = setTimeout(() => void begin(), isWord ? 0 : PAUSE_MS)
    return () => clearTimeout(timer)
  }, [isWaiting, isWord, words.text, begin])
  // out of reach, or too busy: sent again by itself, at once when the network is back
  const isSentAgain = !isMade && problem?.retryable === true && words.text.trim() !== ''
  useEffect(() => (isSentAgain ? keepAsking(begin, browser()) : undefined), [isSentAgain, begin])
  // the field has the focus from the press on, with the caret at the end of words that were kept
  useEffect(() => {
    const area = field.current
    if (!area) return
    area.focus()
    area.setSelectionRange(area.value.length, area.value.length)
  }, [])

  const isUnsent = words.text.trim() !== ''
  useEffect(() => {
    onUnsent(isUnsent)
    return () => onUnsent(false)
  }, [isUnsent, onUnsent])

  // the page is open: what was typed goes into it, but not in the middle of a letter that is put together
  const [isRefused, setRefused] = useState(false)
  useEffect(() => onRefused(isRefused), [isRefused, onRefused])
  useEffect(() => {
    if (!isMade || !editor || isComposing) return
    const since = Date.now()
    const timer = setInterval(() => {
      const area = field.current
      if (editor.isDestroyed || !area) return
      if (!editor.isEditable) return setRefused(Date.now() - since > TAKES_WORDS_MS.most)
      clearInterval(timer)
      const hadFocus = document.activeElement === area
      putFirstWords(editor, { ...now.current, text: area.value }, area.selectionStart)
      keepFirstWords(owner, featureId, null)
      // the text is drawn before the next key is pressed
      flushSync(onDone)
      if (hadFocus) editor.view.focus()
    }, TAKES_WORDS_MS.look)
    return () => clearInterval(timer)
  }, [isMade, editor, isComposing, owner, featureId, onDone])

  return (
    <div className="design-first" data-design-first={isMade ? 'made' : words.sent === null ? 'empty' : 'asked'}>
      <textarea
        ref={field}
        id={id}
        dir="auto"
        rows={3}
        value={words.text}
        maxLength={FEATURE_DESIGN_LIMITS.firstWords}
        aria-label={label}
        aria-describedby={`${id}-hint`}
        placeholder={hint}
        onChange={(event) => put({ ...now.current, text: event.target.value })}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || isComposing || words.text !== '' || words.sent !== null || isMade) return
          event.stopPropagation()
          keepFirstWords(owner, featureId, null)
          onLeave()
        }}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        data-keeps-itself=""
        data-design-first-field=""
      />
      <p id={`${id}-hint`} className="design-first-says" role="status">{t(SAYS[isRefused ? 'refused' : problem && isUnsent ? (isSentAgain ? 'waits' : 'stays') : isSlow ? 'makes' : 'saves'])}</p>
      <SpecsProblemNotice problem={problem} onRetry={() => void begin()} />
    </div>
  )
}
