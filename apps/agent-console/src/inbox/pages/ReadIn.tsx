/** Puts what waits for a person into their language: which one, the button, what came of it, and the translation that then stands below each text of the page. */
import { useId, useState } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { languageName } from '../../ui/language-name.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import type { InLanguage } from '../in-language.tsx'
import { OutsideText } from './Values.tsx'

type Reading = NonNullable<Answer<'approvals.translate'>['reading']>
type Text = Reading['texts'][number]
type Why = NonNullable<Answer<'approvals.translate'>['reason']>

/** Those that most people read. What a browser asks for comes before them, whatever it is. */
const LANGUAGES = 'ar bg bn ca cs da de el en es et fa fi fr he hi hr hu id it ja ko lt lv ms nl no pl pt ro ru sk sl sr sv th tr uk ur vi zh-Hans zh-Hant'.split(' ')
/** The Runtime gives up after 55 seconds, and says so. */
const LONGEST_MS = 70_000
/** A text with more letters gets a box that scrolls. */
const LONG = 1_500

/** `de-AT` and `de` are the same to a reader. Chinese is written in two ways. */
function languageOf(tag: string): string | null {
  try {
    const { language, script } = new Intl.Locale(tag).maximize()
    return language === 'zh' ? `zh-${script}` : language
  } catch {
    return null
  }
}
/** The language of the page, those of the browser, and the others by their names. */
export function languagesFor(language: 'en' | 'de', ofBrowser: readonly string[]): string[] {
  const first = [language, ...ofBrowser.map(languageOf)].filter((one) => one !== null)
  const name = (tag: string): string => languageName(language, tag)
  return [...new Set([...first, ...LANGUAGES.toSorted((a, b) => name(a).localeCompare(name(b), language))])]
}

export interface ReadInProps {
  area: string
  about: { kind: 'approval' | 'question'; id: string }
  /** The page has it as its heading, where no translation has room. Left out: the page says it in its own words. */
  title?: string | undefined
  reading: InLanguage | null
  onRead(reading: InLanguage | null): void
}

export function ReadIn({ area, about: { kind, id }, title, reading: shown, onRead }: ReadInProps) {
  const { t, language } = useTexts()
  const { client, memory } = useConsole()
  const choice = useId()
  const [into, setInto] = useState(() => memory.get('readsIn') ?? language)
  const [isGoing, setGoing] = useState(false)
  const [reading, setReading] = useState<Reading | null>(null)
  const [failure, setFailure] = useState<{ why: Why } | { error: ApiError | null } | null>(null)
  const all = languagesFor(language, globalThis.navigator?.languages ?? [])
  const name = (tag: string): string => languageName(language, tag)

  const translate = async (): Promise<void> => {
    setGoing(true)
    setFailure(null)
    try {
      const body = { language: into }
      const { reading: found, reason } = await (kind === 'approval'
        ? client('approvals.translate', { params: { area, approval: id }, body }, { timeoutMs: LONGEST_MS })
        : client('questions.translate', { params: { area, question: id }, body }, { timeoutMs: LONGEST_MS }))
      memory.set('readsIn', into)
      setReading(found)
      onRead(found && inLanguage(found))
      if (!found) setFailure({ why: reason ?? 'no_answer' })
    } catch (error) {
      setFailure({ error: error instanceof ApiError ? error : null })
    }
    setGoing(false)
  }
  const now = shown && reading
  const differ = now?.texts.filter(isOther).length ?? 0
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0">
          <label htmlFor={choice} className="mb-1 block text-label text-secondary">{t('inbox.translated.into')}</label>
          <select id={choice} value={into} disabled={isGoing} onChange={(event) => setInto(event.target.value)} className={FIELD}>
            {[...new Set([...all, into])].map((tag) => <option key={tag} value={tag}>{name(tag)}</option>)}
          </select>
        </div>
        <Button disabled={isGoing} onClick={() => void translate()}>{t('inbox.translated.go')}</Button>
        {reading && reading.texts.length > 0 && <Button onClick={() => onRead(now ? null : inLanguage(reading))}>{t(now ? 'inbox.translated.hide' : 'inbox.translated.again')}</Button>}
      </div>
      <Said isResult className="space-y-3 empty:hidden" when={JSON.stringify([isGoing, now?.language, now?.at])}>
        {isGoing && <p className="text-label text-secondary">{t('inbox.translated.going')}</p>}
        {!isGoing && now && (now.texts.length === 0 ? <p className="text-label">{now.leftOut > 0 ? t('inbox.translated.tooLong') : t('inbox.translated.nothing', { language: name(now.language) })}</p> : (
          <Notice title={t('inbox.translated.by', { language: name(now.language) })}>
            <p>{t(`inbox.translated.by.${kind}`, { model: visible(now.model ?? '') })}</p>
            {now.leftOut > 0 && <p className="mt-1">{t('inbox.translated.leftOut', { count: now.leftOut })}</p>}
          </Notice>
        ))}
        {!isGoing && differ > 0 && <Notice kind="bad" title={t('inbox.translated.differ', { count: differ })}>{t('inbox.translated.differ.more')}</Notice>}
      </Said>
      {now && title !== undefined && <Below one={now.texts.find(({ text }) => text === title)} into={now.language} isTitle />}
      {!isGoing && failure && (
        <div role="alert">
          {'why' in failure ? <Notice kind="bad" title={t('inbox.translated.none')}>{t(`inbox.translated.why.${failure.why}`)}</Notice> : failure.error ? <ErrorWords error={failure.error} /> : <Notice kind="bad" title={t('inbox.translated.none')}>{t('inbox.translated.unsure')}</Notice>}
        </div>
      )}
    </div>
  )
}

const isOther = ({ differs: { missing, added, isShort } }: Text): boolean => missing.length > 0 || added.length > 0 || isShort

/** Where the page shows a part of a text by itself, such as the words of a system in a question of the Runtime, the paragraphs of this part count. */
function partOf(texts: readonly Text[], text: string): Text | undefined {
  const whole = texts.find((one) => one.text === text)
  if (whole || text.trim() === '') return whole
  for (const one of texts) {
    if (!one.text.includes(text)) continue
    const pieces = one.pieces.filter((piece) => text.includes(piece.text))
    if (pieces.some(({ said }) => said !== null)) return { ...one, text, pieces }
  }
  return undefined
}

export function inLanguage({ texts, language }: Reading): InLanguage {
  return {
    show: (text) => <Below one={partOf(texts, text)} into={language} />,
    said: (text) => {
      const one = texts.find((known) => known.text === text)
      return one ? one.pieces.map((piece) => piece.said ?? piece.text).join(' ') : null
    },
  }
}

/** The translation of one text. Each paragraph stands beside the one that it says, so that nobody has to look for it. */
function Below({ one, into, isTitle = false }: { one: Text | undefined; into: string; isTitle?: boolean }) {
  const { t, language } = useTexts()
  if (!one) return null
  const { from, pieces, differs: { missing, added, isShort } } = one
  const name = { language: languageName(language, into), from: languageName(language, from) }
  const label = isTitle ? t('inbox.translated.title', name) : t(from === 'und' ? 'inbox.translated.ofUnknown' : 'inbox.translated.of', name)
  const isLong = pieces.reduce((sum, { text }) => sum + text.length, 0) > LONG
  const list = (words: readonly string[]): string => new Intl.ListFormat(language).format(words.map(visible))
  return (
    <div data-translated className="@container mt-2 border-s-2 border-info/60 ps-3 text-label">
      <p className="mb-1 text-secondary">{label}</p>
      <div {...(isLong && { tabIndex: 0, role: 'group', 'aria-label': label })} className={`space-y-2 ${isLong ? 'max-h-96 overflow-auto' : ''}`}>
        {pieces.map(({ text, said }, at) => (
          <div key={at} className={pieces.length > 1 ? 'grid gap-x-4 @md:grid-cols-2' : ''}>
            {pieces.length > 1 && (
              <p lang={from} dir="auto" className="hidden wrap-anywhere whitespace-pre-wrap text-secondary @md:block"><OutsideText text={text} /></p>
            )}
            <p lang={said === null ? from : into} dir="auto" className="wrap-anywhere whitespace-pre-wrap"><OutsideText text={said ?? text} /></p>
          </div>
        ))}
      </div>
      {isOther(one) && (
        <div role="note" aria-label={t('inbox.translated.differ.here')} className="mt-2 font-medium wrap-anywhere text-destructive">
          {missing.length > 0 && <p>{t('inbox.translated.missing', { what: list(missing) })}</p>}
          {added.length > 0 && <p>{t('inbox.translated.added', { what: list(added) })}</p>}
          {isShort && <p>{t('inbox.translated.short')}</p>}
        </div>
      )}
    </div>
  )
}
