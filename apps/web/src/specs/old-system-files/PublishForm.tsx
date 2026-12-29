/** OLD-7: what is to be published: which rules, of which areas, in which forms. Beside it stands what the files will hold. */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import { createIdempotencyKey, OLD_SYSTEM_FILE_RULES, OLD_SYSTEM_FORMS, type OldSystemFilesView, type OldSystemHolds, type OldSystemPublication } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { CardChoice } from '../components/CardChoice'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_LABEL, SPECS_LINK_WRAP } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import type { ProjectParams } from '../old-system/useOldSystem'
import { areasFound, areasInAll, FIND_FROM, figureLine, FIRST_FORM, FORM_HINT_KEYS, FORM_KEYS, formFault, formOf, nowBody, publishBody, publishProblem, RULES_HINT_KEYS, RULES_KEYS, toggled, type PublishForm as Form } from './model'
import { useHolds, type Counted } from './usePublications'

const TICK = 'mt-0.5 size-4 shrink-0 accent-accent-solid'

/** What a choice holds, in sentences. */
export function Holds({ holds, isOld, checkHref }: { holds: OldSystemHolds; isOld: boolean; checkHref: string }) {
  const { t } = useTranslation()
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const figure = figureLine(holds.figure, t)
  if (holds.rules === 0) return <p className="text-label-sm" data-publish-holds={0}>{t('specs.oldSystemFiles.now.none')}</p>
  return (
    <div className={`flex min-w-0 flex-col gap-2 text-label-sm wrap-anywhere ${isOld ? 'opacity-60' : ''}`} aria-busy={isOld || undefined} data-publish-holds={holds.rules}>
      <p className="text-label font-medium">{t('specs.oldSystemFiles.now.rules', { ...n(holds.rules), areas: t('specs.oldSystemFiles.now.areas', n(holds.areas)) })}</p>
      <p data-publish-confirmed={holds.confirmed}>{t('specs.oldSystemFiles.now.confirmed', { number: formatNumber(holds.confirmed), all: formatNumber(holds.rules) })}</p>
      {holds.differences > 0 && <p data-publish-differences={holds.differences}>{t('specs.oldSystemFiles.now.differences', n(holds.differences))}</p>}
      {holds.toAccept > 0 && (
        <div className="flex min-w-0 flex-col items-start gap-1 border-s-2 border-info/50 ps-3" data-publish-words={holds.toAccept}>
          <p>{t('specs.oldSystemFiles.now.toAccept', n(holds.toAccept))}</p>
          <ShellLink href={checkHref} className={SPECS_LINK_WRAP}>{t('specs.oldSystemFiles.now.toCheck')}</ShellLink>
        </div>
      )}
      {figure && <p data-publish-figure="">{figure}</p>}
      {holds.hidden > 0 && <p className="text-foreground/70" data-publish-hidden={holds.hidden}>{t('specs.oldSystemFiles.now.hidden', n(holds.hidden))}</p>}
    </div>
  )
}

export function Now({ id, counted, checkHref, idle }: { /** Of what it says. */ id: string; counted: Counted; /** Where new words for rules are accepted. */ checkHref: string; /** Nothing is chosen that could be counted. */ idle: boolean }) {
  const { t } = useTranslation()
  const { holds, isOld, problem, again } = counted
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2 rounded-lg bg-sunken p-4" data-publish-now={problem ? 'failed' : isOld ? 'reading' : holds ? 'ready' : 'empty'}>
      <h3 id={`${id}-title`} className="text-label font-semibold">{t('specs.oldSystemFiles.now.title')}</h3>
      <div role="status" id={id} className="min-w-0">
        {idle ? <p className="text-label-sm text-foreground/70">{t('specs.oldSystemFiles.form.areasEmpty')}</p> : problem ? null : holds ? <Holds holds={holds} isOld={isOld} checkHref={checkHref} /> : <SkeletonRows rows={3} label={t('specs.oldSystemFiles.now.loading')} />}
      </div>
      {/* too many rules are as many the next time */}
      {!idle && problem && <SpecsProblemNotice problem={problem} onRetry={problem.key === 'specs.oldSystemFiles.error.tooMany' ? undefined : again} />}
    </section>
  )
}

/** All areas, or the ones that are ticked. */
function Areas({ areas, chosen, busy, fault, onChange }: { areas: OldSystemFilesView['areas']; chosen: Form['areas']; busy: boolean; fault: boolean; onChange(areas: Form['areas']): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const found = areasFound(areas, words)
  const ids = areas.map((a) => a.id)
  const n = (count: number) => ({ count, number: formatNumber(count) })
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 id={id} className={SPECS_LABEL}>{t('specs.oldSystemFiles.form.areas')}</h3>
      <CardChoice
        label={{ by: id }}
        name="publish-areas"
        value={chosen === null ? 'all' : 'some'}
        busy={busy}
        options={[
          { value: 'all', name: t('specs.oldSystemFiles.form.areasAll', n(areasInAll(areas))) },
          { value: 'some', name: t('specs.oldSystemFiles.form.areasSome') },
        ]}
        onPick={(value) => onChange(value === 'all' ? null : [])}
      />
      {chosen !== null && (
        <div className="flex min-w-0 flex-col gap-2">
          {areas.length >= FIND_FROM && <input type="search" className={SPECS_FIELD} value={words} aria-label={t('specs.oldSystemFiles.form.areasFind')} placeholder={t('specs.oldSystemFiles.form.areasFind')} onChange={(event) => setWords(event.target.value)} data-publish-find="" />}
          <ul role="list" aria-labelledby={id} className="flex max-h-64 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border" data-publish-areas={chosen.length}>
            {found.map((area) => (
              <li key={area.id}>
                <label className="flex min-h-11 min-w-0 items-center gap-2.5 px-3 py-2 text-label-sm">
                  <input type="checkbox" className="size-4 shrink-0 accent-accent-solid" checked={chosen.includes(area.id)} disabled={busy} onChange={() => onChange(toggled(ids, chosen, area.id))} data-publish-area={area.id} />
                  <span className="min-w-0 flex-1 wrap-anywhere"><bdi>{area.title}</bdi></span>
                  <span className="shrink-0 text-foreground/70">{t('specs.oldSystemFiles.form.areaRules', n(area.rules))}</span>
                </label>
              </li>
            ))}
            {found.length === 0 && <li className="px-3 py-2 text-label-sm text-foreground/70">{t('specs.oldSystemFiles.form.areasNone')}</li>}
          </ul>
          <p className={`text-label-sm ${fault ? 'text-destructive' : 'text-foreground/70'}`} role={fault ? 'alert' : undefined} data-publish-chosen={chosen.length}>
            {chosen.length === 0 ? t('specs.oldSystemFiles.form.areasEmpty') : t('specs.oldSystemFiles.form.areasChosen', n(chosen.length))}
          </p>
        </div>
      )}
    </div>
  )
}

function Names({ client, params, systemId, view, onNames, onStale }: { client: SpecsClient; params: ProjectParams; systemId: string; view: Pick<OldSystemFilesView, 'names' | 'mayName'>; onNames(names: boolean): void; onStale(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSendOf(publishProblem, onStale)
  /** What was pressed, until the answer is there. */
  const [wanted, setWanted] = useState<boolean | null>(null)
  if (!view.mayName) return <p className="text-label-sm text-foreground/70 wrap-anywhere" data-publish-names={String(view.names)}>{t(view.names ? 'specs.oldSystemFiles.form.namesOn' : 'specs.oldSystemFiles.form.namesOff')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-2" data-publish-names={String(view.names)}>
      <div className="flex min-w-0 items-start gap-3">
        <SettingsSwitch
          id={id}
          checked={wanted ?? view.names}
          aria-disabled={busy || undefined}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            const names = event.target.checked
            void send(async () => {
              setWanted(names)
              try {
                onNames((await client.call('specs.oldSystemFiles.names', { params: { ...params, systemId }, body: { names } })).names)
              } finally {
                setWanted(null)
              }
            })
          }}
        />
        <div className="flex min-w-0 flex-col gap-0.5 text-label-sm">
          <label htmlFor={id} className="font-medium wrap-anywhere">{t('specs.oldSystemFiles.form.names')}</label>
          <p id={`${id}-hint`} className="text-foreground/70 wrap-anywhere">{t('specs.oldSystemFiles.form.namesHint')}</p>
        </div>
      </div>
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}

export interface PublishFormProps {
  client: SpecsClient
  params: ProjectParams
  systemId: string
  checkHref: string
  view: OldSystemFilesView
  seq: number
  onNames(names: boolean): void
  onPublished(publication: OldSystemPublication): void
  onStale(): void
}

export function PublishForm({ client, params, systemId, checkHref, view, seq, onNames, onPublished, onStale }: PublishFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<Form>(FIRST_FORM)
  const [touched, setTouched] = useState(false)
  const root = useRef<HTMLFormElement>(null)
  const form = useMemo(() => formOf(typed, view), [typed, view])
  const body = useMemo(() => nowBody(form), [form])
  const counted = useHolds(client, params, systemId, body, seq)
  const { busy, problem, send } = useSendOf(publishProblem, onStale)
  const change = (part: Partial<Form>) => setTyped({ ...form, ...part })
  const fault = formFault(form)
  const isEmpty = !counted.isOld && counted.holds?.rules === 0
  const submit = () => {
    setTouched(true)
    if (fault !== null) return void root.current?.querySelector<HTMLElement>(fault === 'areas' ? '[data-publish-find],[data-publish-area]' : '[data-publish-form]')?.focus()
    if (isEmpty) return
    void send(async () => onPublished(await client.call('specs.oldSystemFiles.publish', { params: { ...params, systemId }, body: publishBody(form) }, { idempotencyKey: createIdempotencyKey() })))
  }
  return (
    <form
      ref={root}
      noValidate
      aria-busy={busy || undefined}
      className="grid min-w-0 items-start gap-5 @3xl:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
      data-publish=""
    >
      <div className="@container flex min-w-0 flex-col gap-5">
        <div className="flex min-w-0 flex-col gap-2">
          <h3 id={`${id}-rules`} className={SPECS_LABEL}>{t('specs.oldSystemFiles.form.what')}</h3>
          <CardChoice label={{ by: `${id}-rules` }} name="publish-rules" value={form.rules} busy={busy} options={OLD_SYSTEM_FILE_RULES.map((value) => ({ value, name: t(RULES_KEYS[value]), hint: t(RULES_HINT_KEYS[value]) }))} onPick={(rules) => change({ rules })} />
        </div>
        {view.areas.length > 1 && <Areas areas={view.areas} chosen={form.areas} busy={busy} fault={touched && fault === 'areas'} onChange={(areas) => change({ areas })} />}
        <fieldset className="flex min-w-0 flex-col gap-2 text-label-sm" disabled={busy}>
          <legend className={`mb-2 ${SPECS_LABEL}`}>{t('specs.oldSystemFiles.form.forms')}</legend>
          <div className="grid min-w-0 gap-3 @md:grid-cols-2">
            {OLD_SYSTEM_FORMS.map((one) => (
              <label key={one} className="flex min-w-0 items-start gap-2.5">
                <input type="checkbox" className={TICK} checked={form.forms.includes(one)} onChange={() => change({ forms: toggled(OLD_SYSTEM_FORMS, form.forms, one) })} aria-labelledby={`${id}-${one}`} aria-describedby={`${id}-${one}-hint`} data-publish-form={one} />
                <span className="flex min-w-0 flex-col wrap-anywhere">
                  <span id={`${id}-${one}`} className="font-medium">{t(FORM_KEYS[one])}</span>
                  <span id={`${id}-${one}-hint`} className="text-foreground/70">{t(FORM_HINT_KEYS[one])}</span>
                </span>
              </label>
            ))}
          </div>
          {form.forms.length === 0 && <p role="alert" className="text-destructive">{t('specs.oldSystemFiles.form.formsNone')}</p>}
        </fieldset>
        <Names client={client} params={params} systemId={systemId} view={view} onNames={onNames} onStale={onStale} />
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <Now id={`${id}-now`} counted={counted} checkHref={checkHref} idle={body === null} />
        <PrimaryButton type="submit" className="w-fit gap-2" disabled={busy} aria-disabled={busy || isEmpty || undefined} aria-describedby={isEmpty ? `${id}-now` : undefined} data-publish-save=""><Download aria-hidden="true" className="size-4" />{t(busy ? 'specs.oldSystemFiles.form.saving' : 'specs.oldSystemFiles.form.save')}</PrimaryButton>
        <p className="text-label-sm text-foreground/70">{t('specs.oldSystemFiles.form.asks')}</p>
        <SpecsProblemNotice problem={problem} />
      </div>
    </form>
  )
}
