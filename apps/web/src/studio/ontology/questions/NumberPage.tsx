/**
 * A new number with one meaning, written by hand (DAT-4, docs/agents/questions.md). It waits in the map like a draft of a program, so the same
 * checks, limits and approvals stand between it and an agent.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import type { StudioAsked, StudioMapDrafts, StudioMapKey } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { usePress } from '../../meanwhile'
import { useOnce } from '../../once'
import { useNameInTitle } from '../../project/title'
import { isGroup, keepUnsent, unsentOf } from '../../unsent'
import { DraftsStanding, useStanding } from '../DraftsStanding'
import { projectMap } from '../map-calls'
import { Problem } from '../parts'
import { amountOf } from './conditions'
import { databaseProblem } from './database-words'
import { cleaned, fieldsOf, INPUT, Labelled, textOf, withField, type Fields } from './form-parts'
import { NumberFields } from './NumberFields'
import { useTableFields } from './table-fields'

export interface NumberPageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  asked: StudioAsked | null
  /** Roles that entries of this map belong to. */
  roles: readonly string[]
  /** The number is in the map. The answer is the list as it is then. */
  onDone(): Promise<StudioAsked | null>
  onOpen(key: StudioMapKey | null): void
}

const START: Fields = { title: '', formula: '' }

/** What nobody can do without. Everything else can be said later, while the number waits. */
export function whatLacks(content: Fields, known: readonly { title: string }[]): ('title' | 'sameTitle' | 'object' | 'formula' | 'knownIs')[] {
  const { title, object, formula, known: answer } = content
  const small = (text: string) => text.normalize('NFC').trim().toLowerCase()
  const name = small(textOf(title))
  return [
    ...(name === '' ? (['title'] as const) : known.some((one) => small(one.title) === name) ? (['sameTitle'] as const) : []),
    ...(textOf(object) === '' ? (['object'] as const) : []),
    ...(textOf(formula).trim() === '' || /\(\s*\)$/.test(textOf(formula)) && textOf(formula).trim() !== 'count()' ? (['formula'] as const) : []),
    ...(answer !== undefined && amountOf(textOf(fieldsOf(answer).is)) === null ? (['knownIs'] as const) : []),
  ]
}
const PLACE = { title: '[data-number-title]', sameTitle: '[data-number-title]', object: '[data-number-table]', formula: '[data-number-how], [data-number-formula-text]', knownIs: '[data-known-is]' } as const

export function NumberPage({ client, params, asked, roles, onDone, onOpen }: NumberPageProps) {
  const { t } = useTranslation()
  const id = useId()
  const place = `map.${params.projectId}.new-number`
  const [content, setContent] = useState<Fields>(() => unsentOf(place, isGroup) ?? START)
  const [lacks, setLacks] = useState<ReturnType<typeof whatLacks>>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const busy = useRef(false)
  const once = useOnce()
  const press = usePress(databaseProblem)
  const standing = useStanding(() => {})
  const form = useRef<HTMLFormElement>(null)
  const calls = useMemo(() => projectMap(client, params), [client, params])
  const fields = useTableFields(calls, textOf(content.object) || null)
  /** When it was written. The same words sent twice are the same number, and two numbers never share a source. */
  const [writtenAt] = useState(() => new Date(serverNow()).toISOString().replace(/\.\d+Z$/, 'Z'))
  useNameInTitle(t('studio.map.questions.newNumber.title'))
  useEffect(() => { form.current?.querySelector<HTMLElement>('[data-number-title]')?.focus() }, [])

  const write = (next: Fields) => {
    keepUnsent(place, JSON.stringify(next) === JSON.stringify(START) ? null : next)
    setContent(next)
    setLacks([])
  }
  const save = async () => {
    if (busy.current) return
    const missing = whatLacks(content, asked?.numbers ?? [])
    setLacks(missing)
    if (missing[0]) return form.current?.querySelector<HTMLElement>(PLACE[missing[0]])?.focus()
    const more = standing.read()
    if (more === null) return
    busy.current = true
    setSending(true)
    setError(null)
    const now = press()
    const before = new Set(asked?.numbers.map((one) => one.id))
    const body: StudioMapDrafts = {
      from: 'studio', ...more,
      entries: [{ kind: 'number', content: { ...cleaned(content), title: withoutStrange(textOf(content.title)).trim(), source: { kind: 'person', ref: 'Studio', place: writtenAt, read_at: writtenAt } } }],
    }
    try {
      await once(body, (idempotencyKey) => client.call('studio.map.drafts', { params, body }, { idempotencyKey }))
      keepUnsent(place, null)
      const after = await onDone()
      const made = after?.numbers.find((one) => !before.has(one.id))
      if (now.isThere()) onOpen(made ? { kind: 'number', id: made.id } : null)
    } catch (caught) {
      setError(caught)
      now.failed(caught)
    } finally {
      busy.current = false
      setSending(false)
    }
  }

  return (
    <section aria-labelledby={id} className="min-w-0 p-4" data-new-number="">
      <form ref={form} onSubmit={(event) => { event.preventDefault(); void save() }} className={CARD}>
        <h2 id={id} className={SECTION_TITLE}>{t('studio.map.questions.newNumber.title')}</h2>
        <p>{t('studio.map.questions.newNumber.about')}</p>
        <Labelled label={t('studio.map.field.title')} hint={t('studio.map.questions.newNumber.titleHint')}>
          {(ids) => <input {...ids} type="text" dir="auto" maxLength={200} value={textOf(content.title)} disabled={sending} aria-invalid={lacks.includes('title') || lacks.includes('sameTitle') || undefined} onChange={({ target }) => write({ ...content, title: target.value })} className={INPUT} data-number-title="" />}
        </Labelled>
        <Labelled label={t('studio.map.field.description')}>
          {(ids) => <input {...ids} type="text" dir="auto" value={textOf(content.description)} disabled={sending} onChange={({ target }) => write(withField(content, 'description', target.value || undefined))} className={INPUT} data-number-means="" />}
        </Labelled>
        <NumberFields content={content} disabled={sending} asked={asked} fields={fields} onChange={write} />
        <DraftsStanding drafts={{ from: 'studio', entries: [{ kind: 'number', content: { ...content, title: textOf(content.title) } }] }} standing={standing} client={client} orgId={params.orgId} roles={roles} busy={sending} />
        <div role="alert">{lacks.length > 0 && <Notice>{lacks.map((one) => <span key={one} className="block" data-lacks={one}>{t(`studio.map.questions.newNumber.lacks.${one}`)}</span>)}</Notice>}</div>
        <Problem error={error} problemOf={databaseProblem} />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <PrimaryButton type="submit" disabled={sending} data-number-save="">{t(sending ? 'studio.map.questions.newNumber.saving' : 'studio.map.questions.newNumber.save')}</PrimaryButton>
          <SecondaryButton disabled={sending} onClick={() => { keepUnsent(place, null); onOpen(null) }}>{t('common.cancel')}</SecondaryButton>
          <span className="min-w-0 flex-1 basis-56 text-label-sm text-secondary">{t('studio.map.questions.newNumber.waits')}</span>
        </div>
      </form>
    </section>
  )
}
