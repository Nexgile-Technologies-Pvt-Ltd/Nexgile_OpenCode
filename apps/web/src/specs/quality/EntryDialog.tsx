/** Add or change one entry of an organisation's catalogue of quality targets (SCP-5). The names between braces in the sentences are its blanks. */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type PlatformClient, type SpecQualityEntry } from '@nexgile/platform-client'
import { SPEC_LANGUAGES, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { QUALITY_SYSTEMS, QUALITY_TOPICS, type QualityBlank, type QualityEntry, type QualityTopic } from '@nexgile/spec-model/quality-catalogue'
import { exampleSentence, QUALITY_ENTRY_LIMITS as LIMITS, type OrgQualityEntry } from '@nexgile/spec-model/quality-entries'
import { formatList } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useLiveForm } from '../edit-version'
import { localDay } from '../../settings/audit-filters'
import { blankNames, blankOf, entryOf, formOf, LANGUAGE_KEYS, problemText, type BlankForm, type EntryForm, type UsualForm } from './entry-form'
import { SYSTEM_KEYS, TOPIC_KEYS } from './labels'
import { entriesProblem, type EntriesProblem } from './entries-problem'

type Client = Pick<PlatformClient, 'call'>
const linesOf = (words: EntryForm['name']): string => SPEC_LANGUAGES.map((language) => words[language]).filter(Boolean).join('\n')

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium wrap-anywhere">{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
    </div>
  )
}

function BlankFields({ id, name, blank, languages, onChange }: { id: string; name: string; blank: BlankForm; languages: readonly SpecLanguage[]; onChange(patch: Partial<BlankForm>): void }) {
  const { t } = useTranslation()
  const examples: readonly SpecLanguage[] = blank.kind === 'text' ? languages : ['en']
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3" data-entry-blank={name}>
      <legend className="px-1 text-label-sm font-medium"><code>{`{${name}}`}</code></legend>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field id={`${id}-label`} label={t('specs.quality.entry.blankLabel')}>
          <input id={`${id}-label`} value={blank.label} maxLength={LIMITS.blankLabel} onChange={(event) => onChange({ label: event.target.value })} className={SPECS_FIELD} data-entry-blank-label="" />
        </Field>
        <Field id={`${id}-kind`} label={t('specs.quality.entry.blankKind')}>
          <select id={`${id}-kind`} value={blank.kind} onChange={(event) => onChange({ kind: event.target.value as QualityBlank['kind'] })} className={SPECS_FIELD} data-entry-blank-kind="">
            <option value="number">{t('specs.quality.entry.kindNumber')}</option>
            <option value="time">{t('specs.quality.entry.kindTime')}</option>
            <option value="text">{t('specs.quality.entry.kindText')}</option>
          </select>
        </Field>
        {blank.kind === 'number' && (
          <>
            <Field id={`${id}-min`} label={t('specs.quality.entry.smallest')}>
              <input id={`${id}-min`} value={blank.min} inputMode="decimal" maxLength={20} onChange={(event) => onChange({ min: event.target.value })} className={SPECS_FIELD} />
            </Field>
            <Field id={`${id}-max`} label={t('specs.quality.entry.largest')}>
              <input id={`${id}-max`} value={blank.max} inputMode="decimal" maxLength={20} onChange={(event) => onChange({ max: event.target.value })} className={SPECS_FIELD} />
            </Field>
          </>
        )}
        {examples.map((language) => (
          <Field key={language} id={`${id}-example-${language}`} label={blank.kind === 'text' ? t('specs.quality.entry.exampleIn', { language: t(LANGUAGE_KEYS[language]) }) : t('specs.quality.entry.example')}>
            <input id={`${id}-example-${language}`} lang={language} value={blank.example[language]} maxLength={LIMITS.blankExample} onChange={(event) => onChange({ example: { ...blank.example, [language]: event.target.value } })} className={SPECS_FIELD} data-entry-blank-example={language} />
          </Field>
        ))}
      </div>
    </fieldset>
  )
}

function UsualFields({ id, n, usual, onChange, onRemove }: { id: string; n: number; usual: UsualForm; onChange(patch: Partial<UsualForm>): void; onRemove(): void }) {
  const { t } = useTranslation()
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3" data-entry-usual="">
      <legend className="px-1 text-label-sm font-medium">{t('specs.quality.entry.usualNumbered', { n })}</legend>
      <Field id={`${id}-text`} label={t('specs.quality.entry.usualText')}>
        <input id={`${id}-text`} value={usual.text} maxLength={LIMITS.usualText} onChange={(event) => onChange({ text: event.target.value })} className={SPECS_FIELD} data-entry-usual-text="" />
      </Field>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field id={`${id}-title`} label={t('specs.quality.entry.sourceTitle')}>
          <input id={`${id}-title`} value={usual.title} maxLength={LIMITS.sourceTitle} onChange={(event) => onChange({ title: event.target.value })} className={SPECS_FIELD} data-entry-usual-title="" />
        </Field>
        <Field id={`${id}-url`} label={t('specs.quality.entry.sourceUrl')}>
          <input id={`${id}-url`} type="url" value={usual.url} maxLength={LIMITS.sourceUrl} onChange={(event) => onChange({ url: event.target.value })} className={SPECS_FIELD} data-entry-usual-url="" />
        </Field>
        <Field id={`${id}-read`} label={t('specs.quality.entry.sourceRead')}>
          <input id={`${id}-read`} type="date" value={usual.read} onChange={(event) => onChange({ read: event.target.value })} className={SPECS_FIELD} data-entry-usual-read="" />
        </Field>
      </div>
      <div><SecondaryButton onClick={onRemove} aria-label={t('specs.quality.entry.removeUsualNumbered', { n })} data-entry-usual-remove="">{t('common.remove')}</SecondaryButton></div>
    </fieldset>
  )
}

export interface EntryDialogProps {
  client: Client
  orgId: string
  /** The entry as it is now, also after somebody else changed it. Null: a new entry of the organisation's own. */
  entry: OrgQualityEntry | null
  /** Its revision; 0 for a product entry nobody changed. */
  revision: number
  /** Somebody deleted it while the form was open. */
  isGone?: boolean
  onSaved(saved: SpecQualityEntry): void
  /** Somebody changed it meanwhile: the page reads the list again. */
  onStale(): void
  onClose(): void
}

export function EntryDialog({ client, orgId, entry, revision, isGone = false, onSaved, onStale, onClose }: EntryDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { values: form, setValues: setForm, set: patch, theirs } = useLiveForm<OrgQualityEntry | null, EntryForm>(entry, formOf)
  // (as it was when the dialog opened: a sentence that is emptied to be written anew must not fold away)
  const [unfolded] = useState<ReadonlySet<SpecLanguage>>(() => new Set(['en', ...SPEC_LANGUAGES.filter((language) => entry?.sentence[language])] as SpecLanguage[]))
  const [checked, setChecked] = useState(0)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<EntriesProblem | null>(null)
  const running = useRef(false)
  const added = useRef(0)
  const request = useRef(createIdempotencyKey())
  const wrong = useRef<HTMLDivElement>(null)
  const made = useMemo(() => entryOf(form), [form])
  const names = blankNames(form.sentence)
  const languages = SPEC_LANGUAGES.filter((language) => form.sentence[language].trim())
  const same = useMemo(() => JSON.stringify(form) === JSON.stringify(formOf(entry)), [form, entry])

  useEffect(() => {
    if (checked > 0) wrong.current?.focus()
  }, [checked])

  async function save() {
    if (running.current) return
    if (made.problems.length > 0) return setChecked((n) => n + 1)
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onSaved(
        entry
          ? await client.call('specs.quality.put', { params: { orgId, entryId: entry.id }, body: { revision, hidden: entry.hidden, entry: made.entry } })
          : await client.call('specs.quality.create', { params: { orgId }, body: { entry: made.entry, hidden: false } }, { idempotencyKey: request.current }),
      )
    } catch (error) {
      const what = entriesProblem(error)
      // a request that was refused is over: the next press is a new one
      if (!what.retryable) request.current = createIdempotencyKey()
      // (the form keeps its words: the person may want them for the question as it is now)
      setProblem(what.stale ? CHANGED_MEANWHILE : what)
      setBusy(false)
      if (what.stale) onStale()
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="quality-entry"
      wide="lg"
      scrollBody
      busy={busy}
      title={entry ? t('specs.quality.entry.changeTitle', { name: entry.name.en ?? Object.values(entry.name)[0] ?? '' }) : t('specs.quality.entry.addTitle')}
      description={<p>{t('specs.quality.entry.intro')}</p>}
      onClose={onClose}
      onSubmit={() => {
        if (!same) void save()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || same} aria-disabled={busy || same} data-entry-save="">{busy ? t('specs.quality.entry.saving') : t('specs.quality.entry.save')}</PrimaryButton>
        </>
      }
    >
      {checked > 0 && made.problems.length > 0 && (
        <div ref={wrong} tabIndex={-1} role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive outline-none focus-visible:ring-2 focus-visible:ring-accent" data-entry-problems={made.problems.map((p) => p.code).join(' ')}>
          <p className="font-medium">{t('specs.quality.entry.problems')}</p>
          <ul className="ms-4 list-disc">
            {[...new Set(made.problems.map((p) => problemText(p, t)))].map((text) => <li key={text} className="wrap-anywhere">{text}</li>)}
          </ul>
        </div>
      )}
      <SpecsProblemNotice problem={isGone ? { key: 'specs.quality.entry.gone' } : problem} />
      {!isGone && (
        <BothChanged
          fields={[
            theirs.question !== undefined && [t('specs.quality.entry.question'), theirs.question],
            theirs.topic !== undefined && [t('specs.quality.entry.topic'), t(TOPIC_KEYS[theirs.topic])],
            theirs.systems !== undefined && [t('specs.quality.entry.systems'), formatList(theirs.systems.map((s) => t(SYSTEM_KEYS[s])))],
            theirs.name !== undefined && [t('specs.quality.entry.name'), linesOf(theirs.name)],
            theirs.sentence !== undefined && [t('specs.quality.entry.sentence'), linesOf(theirs.sentence)],
            theirs.blanks !== undefined && [t('specs.quality.entry.blanks'), Object.entries(theirs.blanks).map(([name, blank]) => `{${name}}: ${blank.label}`).join('\n')],
            theirs.usual !== undefined && [t('specs.quality.entry.usual'), theirs.usual.map((u) => u.text).join('\n')],
            theirs.proof !== undefined && [t('specs.quality.entry.proof'), theirs.proof],
          ]}
        />
      )}
      <Field id={`${id}-question`} label={t('specs.quality.entry.question')} hint={t('specs.quality.entry.questionHint')}>
        <textarea id={`${id}-question`} rows={2} value={form.question} maxLength={LIMITS.question} disabled={busy} onChange={(event) => patch({ question: event.target.value })} aria-describedby={`${id}-question-hint`} className={`${SPECS_FIELD} py-2`} data-entry-question="" />
      </Field>
      <Field id={`${id}-topic`} label={t('specs.quality.entry.topic')}>
        <select id={`${id}-topic`} value={form.topic} disabled={busy} onChange={(event) => patch({ topic: event.target.value as QualityTopic })} className={SPECS_FIELD} data-entry-topic="">
          {QUALITY_TOPICS.map((topic) => <option key={topic} value={topic}>{t(TOPIC_KEYS[topic])}</option>)}
        </select>
      </Field>
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.quality.entry.systems')}</legend>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {QUALITY_SYSTEMS.map((system) => (
            <label key={system} className="flex min-w-0 items-center gap-2 text-label-sm">
              <input type="checkbox" checked={form.systems.includes(system)} disabled={busy} onChange={(event) => patch({ systems: QUALITY_SYSTEMS.filter((s) => (s === system ? event.target.checked : form.systems.includes(s))) })} className="size-4 shrink-0 accent-accent-solid" data-entry-system={system} />
              <span className="min-w-0 wrap-anywhere">{t(SYSTEM_KEYS[system])}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex min-w-0 flex-col gap-3">
        <p className="text-label-sm text-foreground/70">{t('specs.quality.entry.sentenceHint', { example: 'WHEN {people} people search THEN THE {system} SHALL answer within {time} ms' })}</p>
        {SPEC_LANGUAGES.map((language) => (
          <details key={language} open={unfolded.has(language)} className="min-w-0 rounded-lg border border-border" data-entry-language={language}>
            <summary className="cursor-pointer rounded-lg px-3 py-2.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t(LANGUAGE_KEYS[language])}</summary>
            <div role="group" aria-label={t(LANGUAGE_KEYS[language])} className="flex min-w-0 flex-col gap-3 border-t border-border p-3">
              <Field id={`${id}-name-${language}`} label={t('specs.quality.entry.name')}>
                <input id={`${id}-name-${language}`} lang={language} value={form.name[language]} maxLength={LIMITS.name} disabled={busy} onChange={(event) => patch({ name: { ...form.name, [language]: event.target.value } })} className={SPECS_FIELD} data-entry-name={language} />
              </Field>
              <Field id={`${id}-sentence-${language}`} label={t('specs.quality.entry.sentence')}>
                <textarea id={`${id}-sentence-${language}`} lang={language} rows={3} value={form.sentence[language]} maxLength={LIMITS.sentence} disabled={busy} onChange={(event) => patch({ sentence: { ...form.sentence, [language]: event.target.value } })} className={`${SPECS_FIELD} py-2 font-mono`} data-entry-sentence={language} />
              </Field>
            </div>
          </details>
        ))}
      </div>
      {names.map((name) => (
        <BlankFields key={name} id={`${id}-blank-${name}`} name={name} blank={blankOf(form, name)} languages={languages} onChange={(next) => setForm((now) => ({ ...now, blanks: { ...now.blanks, [name]: { ...blankOf(now, name), ...next } } }))} />
      ))}
      {languages.map((language) => {
        const text = exampleSentence({ ...made.entry, id: '' } as unknown as QualityEntry, language, form.systems[0])
        // null: an example is missing or does not fit; saving says which
        if (text === null) return null
        return (
          <div key={language} className="flex min-w-0 flex-col gap-1">
            <span className="text-label-sm font-medium">{t('specs.quality.entry.previewIn', { language: t(LANGUAGE_KEYS[language]) })}</span>
            <code lang={language} className="rounded-md bg-foreground/[0.04] p-2 font-mono text-label-sm wrap-anywhere" data-entry-preview={language}>{text}</code>
          </div>
        )
      })}
      <div className="flex min-w-0 flex-col gap-3">
        <p className="text-label-sm font-medium">{t('specs.quality.entry.usual')}</p>
        <p className="text-label-sm text-foreground/70">{t('specs.quality.entry.usualHint')}</p>
        {form.usual.map((usual, i) => (
          <UsualFields
            key={usual.key}
            id={`${id}-usual-${usual.key}`}
            n={i + 1}
            usual={usual}
            onChange={(next) => patch({ usual: form.usual.map((u) => (u.key === usual.key ? { ...u, ...next } : u)) })}
            onRemove={() => patch({ usual: form.usual.filter((u) => u.key !== usual.key) })}
          />
        ))}
        {form.usual.length < LIMITS.usual && (
          <div>
            <SecondaryButton disabled={busy} onClick={() => patch({ usual: [...form.usual, { key: `n${++added.current}`, text: '', title: '', url: '', read: localDay(new Date(serverNow())) }] })} data-entry-usual-add="">{t('specs.quality.entry.addUsual')}</SecondaryButton>
          </div>
        )}
      </div>
      <Field id={`${id}-proof`} label={t('specs.quality.entry.proof')}>
        <textarea id={`${id}-proof`} rows={2} value={form.proof} maxLength={LIMITS.proof} disabled={busy} onChange={(event) => patch({ proof: event.target.value })} className={`${SPECS_FIELD} py-2`} data-entry-proof="" />
      </Field>
    </SettingsDialog>
  )
}
