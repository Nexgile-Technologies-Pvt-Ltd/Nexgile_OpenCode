/** OLD-6: the texts of a change of words, before and after, a page at a time; who may edit takes the new words, writes others, or leaves a text as it is. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WORD_CHANGE_LIMITS, WORD_TEXT_SHOWS, type WordChange, type WordChangeText, type WordTextKind, type WordTextShow } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useKeptLength } from '../../shell/kept-place'
import { ChangedWords } from '../components/ChangedWords'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_AREA, SPECS_BADGE, SPECS_LINK } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import type { ProjectParams } from '../old-system/useOldSystem'
import { describedBy, Field } from '../parity/parts'
import { featurePath, suggestionHref, testCasePath } from '../paths'
import { countsOf, decidedMeanwhile, isDecidable, isTypable, keepDecided, listKey, partsOf, REASON_KEYS, SHOW_KEYS, TEXT_STATE_KEYS, TYPED_FAULT_KEYS, typedFault, wordsProblem, type WordsProblem } from './model'

type SidesOf = Pick<WordChangeText, 'before' | 'after' | 'beforeSpans' | 'afterSpans'>

/** The old and the new words. Side by side where there is room, or one under the other. */
export function Sides({ text, stacked = false, waits = false }: { text: SidesOf; stacked?: boolean; /** The new words are still to be written. */ waits?: boolean }) {
  const { t } = useTranslation()
  const side = 'flex min-w-0 flex-col gap-0.5 rounded-md px-3 py-2'
  return (
    <dl className={`grid min-w-0 gap-2 text-label-sm ${stacked ? '' : '@2xl:grid-cols-2'}`}>
      <div className={`${side} bg-foreground/[0.04]`} data-words-side="before">
        <dt className="text-foreground/70">{t('specs.wordChanges.text.before')}</dt>
        <dd dir="auto" className="whitespace-pre-line wrap-anywhere"><ChangedWords parts={partsOf(text.before, text.beforeSpans)} removed /></dd>
      </div>
      <div className={`${side} bg-accent-tint`} data-words-side="after">
        <dt className="text-foreground/70">{t('specs.wordChanges.text.after')}</dt>
        <dd dir="auto" className="whitespace-pre-line wrap-anywhere">{text.after === null ? <span className="text-foreground/70">{t(waits ? 'specs.wordChanges.text.agentWrites' : 'specs.wordChanges.text.none')}</span> : <ChangedWords parts={partsOf(text.after, text.afterSpans)} />}</dd>
      </div>
    </dl>
  )
}

/** Where the text stands, as a link where the reader can go there. */
function Place({ id, text, at }: { id: string; text: WordChangeText; at: { orgSlug: string; projectKey: string } }) {
  const { t } = useTranslation()
  const name = <span {...nameProps(text.title, 160)} dir="auto" />
  const href = text.kind === 'test' ? (text.caseNumber === null ? null : testCasePath(at.orgSlug, at.projectKey, text.caseNumber)) : text.documentName === null ? null : featurePath(at.orgSlug, at.projectKey, text.documentName)
  return (
    <p id={id} className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere">
      {text.ref && <><span className="font-medium text-foreground">{text.ref}</span> · </>}
      {text.kind === 'name' && <>{t(text.heading === null ? 'specs.wordChanges.text.isTitle' : 'specs.wordChanges.text.isHeading')} · </>}
      {href ? <ShellLink href={href} className={SPECS_LINK}>{name}</ShellLink> : name}
      {text.heading && text.kind === 'rule' && <> · <span dir="auto">{text.heading}</span></>}
    </p>
  )
}

export function OneText({ client, params, change, text, at, mayDecide, isNew, onText, onHold, onMeanwhile, onStale }: {
  client: SpecsClient
  params: ProjectParams
  change: Pick<WordChange, 'id' | 'way'>
  text: WordChangeText
  at: { orgSlug: string; projectKey: string }
  mayDecide: boolean
  /** It was just decided here: the buttons keep the focus. */
  isNew: boolean
  onText(text: WordChangeText): void
  /** Somebody writes in it, so it stays in its place whatever the list asks for. */
  onHold(isHeld: boolean): void
  /** Somebody else decided before: the text as it is now. */
  onMeanwhile(text: WordChangeText): void
  onStale(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSendOf(wordsProblem, onStale)
  const [typed, setTyped] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const buttons = useRef<HTMLDivElement>(null)
  const fault = typed === null ? null : typedFault(typed, text.before)
  const shown = touched && fault ? t(TYPED_FAULT_KEYS[fault], { max: formatNumber(WORD_CHANGE_LIMITS.textChars) }) : null
  const isTyping = typed !== null
  useEffect(() => {
    if (isTyping) field.current?.focus()
  }, [isTyping])
  const seen = { state: text.state, after: text.after }
  /** What stood there when the person began to write. */
  const [begun, setBegun] = useState(seen)
  const isOther = isTyping && (begun.state !== seen.state || begun.after !== seen.after)
  const write = (words: string | null) => {
    setBegun(seen)
    setTyped(words)
    setTouched(false)
    onHold(words !== null)
  }
  const decide = (body: { decision: 'take'; text?: string } | { decision: 'leave' }) =>
    send(async () => {
      let next: WordChangeText
      try {
        next = await client.call('specs.wordChanges.decide', { params: { ...params, changeId: change.id }, body: { textId: text.id, ...body, seen } })
      } catch (error) {
        const now = decidedMeanwhile(error)
        if (now) onMeanwhile(now)
        throw error
      }
      write(null)
      onText(next)
    })
  const close = () => {
    write(null)
    requestAnimationFrame(() => buttons.current?.querySelector<HTMLElement>('[data-words-decide="write"]')?.focus())
  }
  const canDecide = mayDecide && isDecidable(text)
  return (
    <li className="@container flex min-w-0 flex-col gap-2 py-3 first:pt-0" data-words-text={text.kind} data-words-state={text.state} data-words-why={text.reason ?? ''} data-words-ref={text.ref ?? ''} aria-busy={busy || undefined}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <Place id={`${id}-place`} text={text} at={at} />
        <span className="flex min-w-0 flex-wrap gap-1.5">
          {text.isConfirmed && <span className={`${SPECS_BADGE} border-border`} data-words-was-confirmed="">{t('specs.wordChanges.text.confirmed')}</span>}
          {text.by === 'agent' && <span className={`${SPECS_BADGE} border-border`} data-words-by="agent">{t(change.way === 'rewrite' ? 'specs.wordChanges.text.writtenByAgent' : 'specs.wordChanges.text.byAgent')}</span>}
          <span className={`${SPECS_BADGE} ${text.state === 'person' ? 'border-info/50 bg-info-tint' : 'border-border'}`} data-words-badge="">{t(TEXT_STATE_KEYS[text.state])}</span>
        </span>
      </div>
      <Sides text={text} waits={text.state === 'waiting'} />
      {text.reason && <p className="text-label-sm wrap-anywhere">{t(REASON_KEYS[text.reason])}</p>}
      {text.why && <p className="text-label-sm text-foreground/70 wrap-anywhere" data-words-said="">{t('specs.wordChanges.text.said')} <span dir="auto">{text.why}</span></p>}
      {text.state === 'proposed' && text.suggestionId && text.documentName && (
        <ShellLink href={suggestionHref(featurePath(at.orgSlug, at.projectKey, text.documentName), text.suggestionId)} aria-describedby={`${id}-place`} className={`${SPECS_LINK} w-fit text-label-sm`} data-words-suggestion="">{t('specs.wordChanges.text.toSuggestion')}</ShellLink>
      )}
      {canDecide && typed === null && (
        <div ref={buttons} role="group" aria-label={t('specs.wordChanges.decide.label', { name: text.ref ?? text.title })} className="flex min-w-0 flex-wrap gap-2">
          {text.after !== null && text.state !== 'made' && <SecondaryButton disabled={busy} onClick={() => void decide({ decision: 'take' })} data-words-decide="take">{t('specs.wordChanges.decide.take')}</SecondaryButton>}
          {isTypable(text) && <SecondaryButton disabled={busy} onClick={() => write(text.after ?? text.before)} data-words-decide="write">{t('specs.wordChanges.decide.write')}</SecondaryButton>}
          {text.state !== 'left' && <SecondaryButton disabled={busy} onClick={() => void decide({ decision: 'leave' })} data-words-decide="leave">{t('specs.wordChanges.decide.leave')}</SecondaryButton>}
        </div>
      )}
      {typed !== null && (
        <form
          aria-label={t('specs.wordChanges.decide.label', { name: text.ref ?? text.title })}
          className="flex min-w-0 flex-col gap-2"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            if (!canDecide) return
            setTouched(true)
            if (fault) return void field.current?.focus()
            void decide({ decision: 'take', text: typed.trim() })
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || busy) return
            event.stopPropagation()
            close()
          }}
        >
          {(isOther || !canDecide) && !busy && <p role="status" className="text-label-sm wrap-anywhere" data-words-meanwhile="">{t(canDecide ? 'specs.wordChanges.decide.meanwhile' : 'specs.wordChanges.decide.tooLate')}</p>}
          <Field id={`${id}-own`} label={t('specs.wordChanges.decide.own')} fault={shown}>
            <textarea ref={field} id={`${id}-own`} dir="auto" rows={3} className={SPECS_AREA} value={typed} disabled={busy} readOnly={!canDecide} onChange={(event) => setTyped(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(`${id}-own`, false, shown !== null)} data-words-own="" />
          </Field>
          <div className="flex min-w-0 flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy || !canDecide} data-words-own-save="">{t(busy ? 'specs.wordChanges.decide.saving' : 'specs.wordChanges.decide.save')}</PrimaryButton>
            <SecondaryButton disabled={busy} onClick={close}>{t('specs.project.cancel')}</SecondaryButton>
          </div>
        </form>
      )}
      {isNew && <p role="status" className="sr-only">{t(text.state === 'left' ? 'specs.wordChanges.decide.saidLeft' : 'specs.wordChanges.decide.saidTaken')}</p>}
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}

export function TextList({ client, params, change, at, show, kind, seq, onShow, onWriting, onDecided, onStale }: {
  client: SpecsClient
  params: ProjectParams
  change: WordChange
  at: { orgSlug: string; projectKey: string }
  show: WordTextShow
  /** Only names or test cases; null: all. */
  kind: WordTextKind | null
  seq: number
  onShow(show: WordTextShow): void
  /** Somebody writes their own words in one of the texts, or nobody does any more. */
  onWriting(isWriting: boolean): void
  onDecided(): void
  onStale(): void
}) {
  const { t, i18n } = useTranslation()
  const { orgId, projectId } = params
  const [read, setRead] = useState<{ of: string; texts: readonly WordChangeText[]; next: string | null; total: number } | null>(null)
  const [problem, setProblem] = useState<WordsProblem | null>(null)
  const [isReading, setReading] = useState(false)
  /** What was decided here, the last one at the end: it stays in the list with its new state, so that nothing jumps away under the finger. */
  const [decided, setDecided] = useState<readonly string[]>([])
  /** Those that somebody writes in, or that somebody else decided a moment ago. */
  const [held, setHeld] = useState<readonly string[]>([])
  const hold = useCallback((id: string, isHeld: boolean) => setHeld((now) => (now.includes(id) === isHeld ? now : isHeld ? [...now, id] : now.filter((one) => one !== id))), [])
  const stays = useRef<readonly string[]>([])
  stays.current = [...decided, ...held]
  const round = useRef(0)
  const of = `${change.id} ${show} ${kind ?? ''}`
  const loaded = useRef(0)
  const length = useKeptLength('word-texts', read && read.texts.length)
  // as many as there were for whoever comes back; another choice begins with the first page
  loaded.current = read === null || read.of === of ? length : 0
  /** The page after `cursor`; or from the first one as many as show now, so that nothing goes away that somebody looks at. */
  const load = useCallback(
    async (cursor: string | null) => {
      const mine = ++round.current
      const wanted = cursor === null ? loaded.current : 0
      setReading(true)
      try {
        const texts: WordChangeText[] = []
        let at = cursor
        let total = 0
        do {
          const page = await client.call('specs.wordChanges.texts', { params: { orgId, projectId, changeId: change.id }, query: { show, ...(kind ? { kind } : {}), ...(at ? { cursor: at } : {}) } })
          if (mine !== round.current) return
          texts.push(...page.texts)
          at = page.nextCursor
          total = page.total
        } while (at !== null && texts.length < wanted)
        setRead((now) => ({ of, texts: now?.of !== of ? texts : cursor !== null ? [...now.texts, ...texts] : keepDecided(now.texts, texts, stays.current), next: at, total }))
        setProblem(null)
      } catch (error) {
        if (mine === round.current) setProblem(wordsProblem(error))
      } finally {
        if (mine === round.current) setReading(false)
      }
    },
    [client, orgId, projectId, change.id, show, kind, of],
  )
  // other numbers: the texts are others too
  const version = JSON.stringify([change.state, change.trial, change.rules, change.names, change.tests])
  useEffect(() => setDecided([]), [change.state, show])
  const written = useRef(new Set<string>())
  useEffect(() => written.current.clear(), [show, kind])
  const write = (id: string, isWriting: boolean) => {
    hold(id, isWriting)
    written.current[isWriting ? 'add' : 'delete'](id)
    onWriting(written.current.size > 0)
  }
  useEffect(() => {
    void load(null)
    return () => {
      round.current += 1
    }
  }, [load, seq, version])
  const counts = countsOf(change)
  const shows = WORD_TEXT_SHOWS.filter((s) => s === show || s === 'all' || counts[s] > 0)
  const locale = i18n.language || 'en'
  const mayDecide = change.allowed.includes('decide')
  const list = read?.of === of ? read : null
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={t(listKey(change, kind))} data-words-list={show} aria-busy={isReading || undefined}>
      <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label={t('specs.wordChanges.list.which')}>
        {shows.map((s) => (
          <SecondaryButton key={s} aria-pressed={s === show} onClick={() => onShow(s)} className={`gap-1.5 ${s === show ? 'border-accent! bg-accent-tint' : ''}`} data-words-show={s}>
            {t(SHOW_KEYS[s])} <span className="tabular-nums">{formatNumber(counts[s], { locale })}</span>
          </SecondaryButton>
        ))}
      </div>
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void load(null)} />}
      {!list && !problem && <SkeletonRows rows={5} label={t('specs.wordChanges.list.loading')} />}
      {list && list.texts.length === 0 && <p className="text-label-sm text-foreground/70" data-words-empty="">{t('specs.wordChanges.list.empty')}</p>}
      {list && list.texts.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border">
          {list.texts.map((text) => (
            <OneText
              key={text.id}
              {...{ client, params, change, text, at, mayDecide, onStale }}
              isNew={decided.at(-1) === text.id}
              onHold={(isHeld) => write(text.id, isHeld)}
              onMeanwhile={(now) => {
                hold(text.id, true)
                setRead((list) => list && { ...list, texts: list.texts.map((one) => (one.id === now.id ? now : one)) })
              }}
              onText={(next) => {
                round.current += 1
                setDecided((now) => [...now.filter((one) => one !== next.id), next.id])
                setRead((now) => now && { ...now, texts: now.texts.map((one) => (one.id === next.id ? next : one)) })
                onDecided()
              }}
            />
          ))}
        </ul>
      )}
      {list && list.next !== null && <SecondaryButton className="w-fit" disabled={isReading} onClick={() => void load(list.next)} data-words-next="">{t('specs.wordChanges.list.more', { count: list.total - list.texts.length, number: formatNumber(list.total - list.texts.length, { locale }) })}</SecondaryButton>}
    </section>
  )
}
