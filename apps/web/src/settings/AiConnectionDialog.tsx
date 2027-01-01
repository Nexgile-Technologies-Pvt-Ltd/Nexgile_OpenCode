/**
 * The organisation AI page's dialogs (WEB-17 step 6): Add or Edit a shared connection, and Replace key.
 *
 * - Add: name, provider (the presets an organisation can share first; one that cannot be shared shows its reason and
 *   is never sent), the API a custom endpoint speaks, an optional base URL with RUN-11's address check, models (one a
 *   line, with the provider's known models as buttons), for a server of the organisation's own what each model can do and
 *   costs (`AiModelDetailsFields`), the default model, the API key (a password field) and "All
 *   workspaces" or chosen workspaces. Save with a problem shows every field's reason and sends nothing.
 * - Add: the provider and its key come first, and the rest (name, address, models,
 *   workspaces) is folded under More choices with what most people keep. The name is the provider's, a key that says
 *   whose it is (`sk-ant-…`) picks its provider until the person picked one, and More choices opens by itself for a
 *   provider that needs an address or models, and for a mistake inside it.
 * - Edit: the same without the key (`PATCH` with the version the page read; 409 `version_conflict` shows
 *   `web.settings.ai.changedElsewhere` with the edits kept and Reload, which shows the stored connection).
 * - Replace key: a password field; the new key reaches every workspace in scope at their next heartbeat.
 * - Add and Replace key ask the provider at once whether it takes the key (`ai-key-check.ts`). Nobody has to wait for it. While it does not, Add
 *   turns into Replace key, which stays open: the connection is stored, and only its key is wrong.
 *
 * A key lives only in this dialog's state: it is emptied when the dialog saves or closes, and never put in a URL,
 * browser storage, `console` or a crash report (`reportSettingsProblem` reports codes only).
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { SettingsLoading } from './components/SettingsLoading'
import type { AiConnection, AiKeyCheck, AiProviderType, Workspace } from '@nexgile/platform-client'
import { ChevronRight } from 'lucide-react'
import { useErrorSummary } from '../pages/error-summary'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { BUDGETS_FLAG } from '../budgets/model'
import { useSetFlag } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { useKnownSession } from '../shell/session'
import { useGap } from '../studio/gaps'
import { devEndpointHosts } from '../host/dev-endpoint-hosts'
import { AiContractPrices, AiModelDetailsFields } from './AiModelDetailsFields'
import { checkKey } from './ai-key-check'
import { MakerFacts, OutsideLink } from './MakerFacts'
import { makerNow, READY_PRESETS } from './makers'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsDialog } from './components/SettingsDialog'
import { reportSettingsProblem } from './settings-crash'
import {
  addLine,
  aiProblem,
  apiKeyProblem,
  baseUrlKeysOf,
  connectionFormOf,
  connectionProblems,
  createBody,
  emptyConnectionForm,
  hasProblems,
  linesOf,
  modelsRequired,
  needsMoreThanKey,
  orgPresetOptions,
  presetLabel,
  presetOfKey,
  presetOption,
  PROVIDER_TYPE_KEYS,
  reloadedConnectionForm,
  slugFromName,
  suggestedName,
  takesContractPrices,
  takesModelDetails,
  updateBody,
  withPreset,
  workspaceSlugOf,
  type AiProblem,
  type ConnectionField,
  type ConnectionForm,
  type FieldProblem,
} from './ai-settings-org-model'

const INPUT = 'rounded-md border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** At most this many workspaces are read for the picker (five pages of 100, the server's page size). */
const WORKSPACE_PAGES = 5

/** The fields the short form shows at once; a mistake in any other opens More choices. */
const SHORT_FIELDS: ReadonlySet<string> = new Set<ConnectionField>(['presetId', 'apiKey'])

export interface ConnectionDialogProps {
  /** Edit this connection; absent: Add connection. */
  editing?: AiConnection | null
  /** The slugs in the list: a new connection's slug is not one of them. */
  takenSlugs: readonly string[]
  /** `check`: what the provider said of the key of a new connection; null when nobody was asked. */
  onSaved(connection: AiConnection, mode: 'add' | 'edit', check: AiKeyCheck | null): void
  /** Reload after a conflict: the list is read again and the dialog shows the stored connection. */
  onReload(): Promise<AiConnection | null>
  onClose(): void
}

export function ConnectionDialog({ editing = null, takenSlugs, onSaved, onReload, onClose }: ConnectionDialogProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const mode = editing ? 'edit' : 'add'
  /** Adding asks for the provider and its key; the rest is under More choices. */
  const short = mode === 'add'
  const firstField = useRef<HTMLInputElement & HTMLSelectElement>(null)
  // showModal() initially focuses the scrollable region. Start typing in the first field instead.
  useLayoutEffect(() => { firstField.current?.focus({ preventScroll: true }) }, [])
  // BLD-1: the makers that are ready to choose, and what each says about the texts that it gets
  const hasMakers = useGap('mdl', org.orgId)
  const presets = useMemo(() => orgPresetOptions({ offers: hasMakers }), [hasMakers])
  const [stored, setStored] = useState<AiConnection | null>(editing)
  const [form, setForm] = useState<ConnectionForm>(() => {
    if (editing) return connectionFormOf(editing)
    const empty = emptyConnectionForm()
    return short ? { ...empty, name: suggestedName(empty.presetId, takenSlugs, presets) } : empty
  })
  const [showsMore, setShowsMore] = useState(false)
  // Short: whether the person picked the provider, and wrote the name, by hand
  const [picked, setPicked] = useState(false)
  const [named, setNamed] = useState(false)
  const [touched, setTouched] = useState<ReadonlySet<ConnectionField> | 'all'>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AiProblem | null>(null)
  // Add: it is stored, and its provider is asked whether it takes the key
  const [added, setAdded] = useState<AiConnection | null>(null)
  const [refused, setRefused] = useState<AiKeyCheck | null>(null)
  const finished = useRef(false)
  const running = useRef(false)
  const allowHosts = useMemo(() => devEndpointHosts(), [])
  // CTL-1: what the organisation pays by its contract counts for its budgets
  const prices = useSetFlag(BUDGETS_FLAG, org.orgId)
  const problems = connectionProblems(form, { mode, allowHosts, prices })
  const serverReasons = problem?.fieldReasons ?? {}
  const preset = presetOption(form.presetId, presets)
  const listed = linesOf(form.models)
  const unchanged = mode === 'edit' && stored !== null && updateBody(form, stored, { prices }) === null

  const shown = (field: ConnectionField): FieldProblem | null => {
    const local = problems[field]
    // A preset's own refusal shows at once: picking it is the mistake
    if (local && (touched === 'all' || touched.has(field) || field === 'presetId')) return local
    return serverReasons[field] ?? null
  }
  const words = (found: FieldProblem | null) => (found ? t(found.key, found.values) : null)

  function change(next: Partial<ConnectionForm> | ((current: ConnectionForm) => ConnectionForm), field?: ConnectionField) {
    setForm(current => (typeof next === 'function' ? next(current) : { ...current, ...next }))
    if (field) setTouched(current => (current === 'all' ? current : new Set([...current, field])))
    if (problem && !problem.conflict) setProblem(null)
  }

  /** Picks a provider. Short: its name with it, and More choices where the provider has more to ask. */
  function pick(presetId: string) {
    const next = withPreset(form, presetId)
    change(current => ({ ...withPreset(current, presetId), ...(short && !named ? { name: suggestedName(presetId, takenSlugs, presets) } : {}) }), 'presetId')
    if (short && needsMoreThanKey(next, presets)) setShowsMore(true)
  }

  function typeKey(apiKey: string) {
    change({ apiKey }, 'apiKey')
    const owner = short && !picked ? presetOfKey(apiKey, presets) : undefined
    if (owner && owner.id !== form.presetId) pick(owner.id)
  }

  /** Once: whoever did not wait for the provider has closed the dialog before it answers. */
  function finish(connection: AiConnection, check: AiKeyCheck | null) {
    if (finished.current) return
    finished.current = true
    onSaved(connection, 'add', check)
  }

  function close() {
    if (added) return finish(added, null)
    if (busy) return
    setForm(current => ({ ...current, apiKey: '' }))
    onClose()
  }

  /** The summary's links and the focus need the field in the page. */
  function openMoreFor(fields: readonly string[]) {
    if (fields.some(field => !SHORT_FIELDS.has(field))) setShowsMore(true)
  }

  async function save() {
    if (running.current) return
    if (hasProblems(problems)) {
      setTouched('all')
      openMoreFor(Object.keys(problems))
      // WEB-12: the summary, and the first field in error takes the focus
      errors.show(true)
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      if (mode === 'add') {
        const answer = await platform.call('ai.connections.create', { params: { orgId: org.orgId }, body: createBody(form, takenSlugs, { prices }) })
        setForm(current => ({ ...current, apiKey: '' }))
        setAdded(answer.connection)
        const check = await checkKey(org.orgId, answer.connection.id)
        if (check?.result === 'credentials' && !finished.current) setRefused(check)
        else finish(answer.connection, check)
      } else if (stored) {
        const body = updateBody(form, stored, { prices })
        if (!body) return
        const answer = await platform.call('ai.connections.update', { params: { orgId: org.orgId, connectionId: stored.id }, body })
        onSaved(answer.connection, 'edit', null)
      }
    } catch (error) {
      const found = aiProblem(error)
      if (!found.silent) setProblem(found)
      if (!found.silent && found.fieldReasons) {
        openMoreFor(Object.keys(found.fieldReasons))
        errors.show(true)
      }
      if (!found.fieldReasons && !found.conflict && !found.notAllowed && !found.gone && !found.retryAfterSeconds && found.key.startsWith('web.common.unexpected')) {
        reportSettingsProblem(error, 'ai')
      }
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  async function reload() {
    setBusy(true)
    try {
      const fresh = await onReload()
      if (fresh) {
        setForm(stored ? reloadedConnectionForm(form, stored, fresh) : connectionFormOf(fresh))
        setStored(fresh)
        setTouched(new Set())
        setProblem(null)
      } else {
        setProblem({ key: 'web.settings.gone', gone: true })
      }
    } finally {
      setBusy(false)
    }
  }

  const slug = mode === 'add' ? slugFromName(form.name, takenSlugs) : stored?.slug ?? ''
  const isOwnInstallation = !!useKnownSession().session?.isSingleOrg
  const baseUrlKeys = baseUrlKeysOf(form.presetId, isOwnInstallation)
  const errors = useErrorSummary([
    { id: `${id}-name`, label: t('web.settings.ai.name'), message: words(shown('name')) },
    { id: `${id}-preset`, label: t('web.settings.ai.provider'), message: words(shown('presetId')) },
    { id: `${id}-api`, label: t('web.settings.ai.api'), message: preset && preset.providerTypes.length > 1 ? words(shown('providerType')) : null },
    { id: `${id}-url`, label: t(baseUrlKeys.label), message: words(shown('baseUrl')) },
    { id: `${id}-models`, label: t('web.settings.ai.models'), message: words(shown('models')) },
    { id: `${id}-details`, label: t(takesContractPrices(form, { prices }) ? 'web.settings.ai.contractPrices' : 'web.settings.ai.modelDetails'), message: words(shown('modelDetails')) },
    { id: `${id}-default`, label: t('web.settings.ai.defaultModel'), message: words(shown('defaultModel')) },
    { id: `${id}-key`, label: t('web.settings.ai.apiKey'), message: mode === 'add' ? words(shown('apiKey')) : null },
    { id: `${id}-scope-chosen`, label: t('web.settings.ai.workspaces'), message: words(shown('workspaceIds')) },
  ])
  const required = modelsRequired(form)
  // "Another provider" stands behind all the others, also behind those that cannot be shared: the line below the field says so
  const shareable = presets.filter(option => !option.problem && option.id !== 'custom')
  const barred = presets.filter(option => option.problem)
  const ready = hasMakers ? READY_PRESETS.flatMap(key => shareable.find(option => option.id === key) ?? []) : []
  const others = shareable.filter(option => !ready.includes(option))
  const maker = hasMakers ? makerNow(form.presetId, form.baseUrl, preset?.url ?? '') : null

  // Its key says whose it is: which provider it picked, or that another one is chosen
  const keyOwner = short && form.presetId !== 'custom' ? presetOfKey(form.apiKey, presets) : undefined

  const nameField = (
    <Field id={`${id}-name`} label={t('web.settings.ai.name')} hint={slug ? t('web.settings.ai.nameHint', { slug: workspaceSlugOf(slug) }) : undefined} error={words(shown('name'))}>
      {described => (
        <input
          id={`${id}-name`}
          ref={short ? undefined : firstField}
          value={form.name}
          disabled={busy}
          maxLength={120}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={shown('name') ? true : undefined}
          aria-describedby={described}
          data-ai-field="name"
          onChange={(event) => {
            setNamed(true)
            change({ name: event.target.value }, 'name')
          }}
          className={`h-9 ${INPUT} ${shown('name') ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
        />
      )}
    </Field>
  )
  const providerField = (
    <Field id={`${id}-preset`} label={t('web.settings.ai.provider')} hint={form.presetId === 'custom' || shown('presetId') ? undefined : t('web.settings.ai.providerHint')} error={words(shown('presetId'))}>
      {described => (
        <select
          id={`${id}-preset`}
          ref={short ? firstField : undefined}
          value={form.presetId}
          disabled={busy}
          aria-invalid={shown('presetId') ? true : undefined}
          aria-describedby={described}
          data-ai-field="preset"
          onChange={(event) => {
            setPicked(true)
            pick(event.target.value)
          }}
          className={`h-9 ${INPUT} ${shown('presetId') ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
        >
          {/* An organisation's own preset this build no longer lists still shows (Edit) */}
          {!preset && <option value={form.presetId}>{presetLabel(form.presetId)}</option>}
          {ready.length > 0 && (
            <optgroup label={t('web.settings.ai.maker.ready')}>
              {ready.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </optgroup>
          )}
          {ready.length > 0 ? (
            <optgroup label={t('web.settings.ai.maker.others')}>
              {others.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </optgroup>
          ) : others.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
          {barred.length > 0 && (
            <optgroup label={t('web.settings.ai.cannotShare')}>
              {barred.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </optgroup>
          )}
          <option value="custom">{t('web.settings.ai.presetCustom')}</option>
        </select>
      )}
    </Field>
  )
  const keyField = short && (
    <Field id={`${id}-key`} label={t('web.settings.ai.apiKey')} hint={t('web.settings.ai.apiKeyHintShort')} error={words(shown('apiKey'))}>
      {described => (
        <input
          id={`${id}-key`}
          type="password"
          value={form.apiKey}
          placeholder={builtIn(preset?.keyPlaceholder)}
          disabled={busy}
          {...KEY_FIELD}
          aria-invalid={shown('apiKey') ? true : undefined}
          aria-describedby={described}
          data-ai-field="apiKey"
          onChange={event => typeKey(event.target.value)}
          className={`h-9 font-mono ${INPUT} ${shown('apiKey') ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
        />
      )}
    </Field>
  )
  const modelFields = (
    <>
      {preset && preset.providerTypes.length > 1 && (
        <Field id={`${id}-api`} label={t('web.settings.ai.api')} error={words(shown('providerType'))}>
          {described => (
            <select
              id={`${id}-api`}
              value={form.providerType}
              disabled={busy}
              aria-describedby={described}
              data-ai-field="providerType"
              onChange={event => change({ providerType: event.target.value as AiProviderType }, 'providerType')}
              className={`h-9 ${INPUT} border-[color:var(--border-control)]`}
            >
              {preset.providerTypes.map(type => <option key={type} value={type}>{t(PROVIDER_TYPE_KEYS[type])}</option>)}
            </select>
          )}
        </Field>
      )}

      <Field id={`${id}-url`} label={t(baseUrlKeys.label)} hint={t(baseUrlKeys.hint)} error={words(shown('baseUrl'))}>
        {described => (
          <input
            id={`${id}-url`}
            type="url"
            inputMode="url"
            value={form.baseUrl}
            disabled={busy}
            placeholder={preset?.url || preset?.urlPlaceholder || 'https://'}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={shown('baseUrl') ? true : undefined}
            aria-describedby={described}
            data-ai-field="baseUrl"
            onChange={event => change({ baseUrl: event.target.value }, 'baseUrl')}
            className={`h-9 font-mono ${INPUT} ${shown('baseUrl') ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
          />
        )}
      </Field>

      <Field
        id={`${id}-models`}
        label={t('web.settings.ai.models')}
        hint={required ? t('web.settings.ai.modelsHintRequired') : t('web.settings.ai.modelsHintOptional')}
        error={words(shown('models'))}
      >
        {described => (
          <textarea
            id={`${id}-models`}
            rows={4}
            value={form.models}
            disabled={busy}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            aria-invalid={shown('models') ? true : undefined}
            aria-describedby={described}
            data-ai-field="models"
            onChange={event => change({ models: event.target.value }, 'models')}
            className={`py-2 font-mono ${INPUT} ${shown('models') ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
          />
        )}
      </Field>
      {preset && preset.knownModels.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-label-sm font-medium" id={`${id}-known`}>{t('web.settings.ai.knownModels')}</span>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`${id}-known`}>
            {preset.knownModels.map(model => (
              <SecondaryButton
                key={model}
                disabled={busy || listed.includes(model)}
                onClick={() => change(current => ({ ...current, models: addLine(current.models, model) }), 'models')}
                className="font-mono"
                data-ai-known-model={model}
              >
                {model}
              </SecondaryButton>
            ))}
          </div>
        </div>
      )}

      {takesModelDetails(form) && (
        <AiModelDetailsFields
          id={`${id}-details`}
          models={listed}
          details={form.modelDetails}
          disabled={busy}
          showProblems={touched === 'all'}
          onChange={(model, details) => change(current => ({ ...current, modelDetails: { ...current.modelDetails, [model]: details } }))}
        />
      )}
      {takesContractPrices(form, { prices }) && (
        <AiContractPrices
          id={`${id}-details`}
          listed={listed}
          known={preset?.knownModels ?? []}
          details={form.modelDetails}
          disabled={busy}
          showProblems={touched === 'all'}
          onChange={(model, details) => change(current => ({ ...current, modelDetails: { ...current.modelDetails, [model]: details } }))}
        />
      )}

      <Field id={`${id}-default`} label={t('web.settings.ai.defaultModel')} error={words(shown('defaultModel'))}>
        {described => (
          <select
            id={`${id}-default`}
            value={form.defaultModel}
            disabled={busy}
            aria-invalid={shown('defaultModel') ? true : undefined}
            aria-describedby={described}
            data-ai-field="defaultModel"
            onChange={event => change({ defaultModel: event.target.value }, 'defaultModel')}
            className={`h-9 font-mono ${INPUT} ${shown('defaultModel') ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
          >
            <option value="">{listed.length > 0 ? t('web.settings.ai.defaultFirstListed') : t('web.settings.ai.defaultProvider')}</option>
            {form.defaultModel && !listed.includes(form.defaultModel) && <option value={form.defaultModel}>{form.defaultModel}</option>}
            {listed.map(model => <option key={model} value={model}>{model}</option>)}
          </select>
        )}
      </Field>
    </>
  )
  const scopeFields = (
    <WorkspaceScope
      id={`${id}-scope`}
      form={form}
      busy={busy}
      error={words(shown('workspaceIds'))}
      onChange={next => change(next, 'workspaceIds')}
    />
  )

  if (added && refused) return <ReplaceKeyDialog key="refused" connection={added} refused={refused} onSaved={finish} onClose={() => finish(added, refused)} />

  return (
    <SettingsDialog
      name={mode === 'add' ? 'add-ai-connection' : 'edit-ai-connection'}
      wide
      scrollBody
      title={short ? t('web.settings.ai.connectTitle') : t('web.settings.ai.editTitle', { name: stored?.name ?? '' })}
      description={<p>{short ? t('web.settings.ai.connectDescription') : t('web.settings.ai.editDescription')}</p>}
      busy={busy && !added}
      onClose={close}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={close} disabled={busy && !added}>{t(added ? 'web.settings.ai.check.skip' : 'cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || unchanged} aria-disabled={busy || unchanged} data-ai-connection-save="">
            {busy ? t(added ? 'web.settings.ai.check.trying' : 'web.settings.ai.saving') : t(short ? 'web.settings.ai.connect' : 'web.settings.ai.save')}
          </PrimaryButton>
        </>
      }
    >
      {problem?.conflict && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-ai-conflict="">
          <span>{t('web.settings.ai.changedElsewhere')}</span>
          <div>
            <SecondaryButton onClick={() => void reload()} disabled={busy}>{t('web.settings.ai.reload')}</SecondaryButton>
          </div>
        </div>
      )}

      {errors.summary}
      {added && <Asking name={added.name} />}
      {short ? (
        <>
          {providerField}
          {keyField}
          {maker && <p className="-mt-2 text-label-sm"><OutsideLink to={maker.maker.keyAt}>{t('web.settings.ai.maker.keyAt', { name: maker.maker.name })}</OutsideLink></p>}
          {keyOwner && (
            <p role="status" className="text-label-sm text-foreground/80" data-ai-key-owner={keyOwner.id}>
              {t(keyOwner.id === form.presetId ? 'web.settings.ai.keyOwner' : 'web.settings.ai.keyOfAnother', { provider: keyOwner.label })}
            </p>
          )}
          {maker && <MakerFacts {...maker} />}
          <div className="flex flex-col gap-4 border-t border-border pt-3">
            <button
              type="button"
              aria-expanded={showsMore}
              aria-controls={showsMore ? `${id}-more` : undefined}
              disabled={busy}
              onClick={() => setShowsMore(!showsMore)}
              className="flex min-h-9 items-center gap-1.5 self-start rounded-md pe-2 text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
              data-ai-more=""
            >
              <ChevronRight aria-hidden="true" className={`size-4 shrink-0 motion-safe:transition-transform ${showsMore ? 'rotate-90' : 'rtl:rotate-180'}`} />
              {t('web.settings.ai.moreChoices')}
            </button>
            {showsMore ? (
              <div id={`${id}-more`} className="flex flex-col gap-4">
                {nameField}
                {modelFields}
                {scopeFields}
              </div>
            ) : (
              <p className="-mt-3 text-label-sm text-foreground/65">{t('web.settings.ai.moreChoicesHint')}</p>
            )}
          </div>
        </>
      ) : (
        <>
          {nameField}
          {providerField}
          {maker && <MakerFacts {...maker} />}
          {modelFields}
          {scopeFields}
        </>
      )}

      {problem && !problem.conflict && !problem.fieldReasons && <ProblemNotice problem={problem} />}
      {problem?.fieldReasons && <ProblemNotice problem={{ key: 'web.settings.ai.checkFields' }} />}
    </SettingsDialog>
  )
}

/** "All workspaces" or chosen ones, with the organisation's workspaces to tick (read when "Chosen" is picked). */
function WorkspaceScope({ id, form, busy, error, onChange }: {
  id: string
  form: ConnectionForm
  busy: boolean
  error: string | null
  onChange(next: Partial<ConnectionForm>): void
}) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null)
  const [failed, setFailed] = useState(false)
  const chosen = form.scope === 'selected'

  useEffect(() => {
    if (!chosen || workspaces !== null) return
    let current = true
    ;(async () => {
      const found: Workspace[] = []
      let cursor: string | undefined
      for (let page = 0; page < WORKSPACE_PAGES; page++) {
        const answer = await platform.call('workspaces.list', { params: { orgId: org.orgId }, query: { kind: 'interactive', limit: 100, ...(cursor ? { cursor } : {}) } })
        found.push(...answer.items)
        if (!answer.nextCursor) break
        cursor = answer.nextCursor
      }
      return found
    })().then(
      (found) => { if (current) setWorkspaces(found.sort((a, b) => a.name.localeCompare(b.name, shownLocale()))) },
      () => { if (current) setFailed(true) },
    )
    return () => { current = false }
  }, [chosen, workspaces, org.orgId])

  const known = new Set((workspaces ?? []).map(ws => ws.id))
  const unknown = form.workspaceIds.filter(wsId => workspaces !== null && !known.has(wsId))

  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="mb-1 text-label-sm font-medium">{t('web.settings.ai.workspaces')}</legend>
      <label className="flex items-center gap-2 text-label-sm">
        <input type="radio" name={`${id}-scope`} checked={!chosen} disabled={busy} onChange={() => onChange({ scope: 'all', workspaceIds: [] })} data-ai-scope="all" />
        {t('web.settings.ai.allWorkspaces')}
      </label>
      <label className="flex items-center gap-2 text-label-sm">
        <input type="radio" id={`${id}-chosen`} name={`${id}-scope`} checked={chosen} disabled={busy} onChange={() => onChange({ scope: 'selected' })} data-ai-scope="selected" />
        {t('web.settings.ai.chosenWorkspaces')}
      </label>
      {chosen && (
        <div className="ml-6 flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border border-border px-3 py-2" data-ai-workspace-list="">
          {failed && <p role="alert" className="text-label-sm text-destructive">{t('web.settings.ai.workspacesFailed')}</p>}
          {!failed && workspaces === null && <SettingsLoading />}
          {workspaces?.length === 0 && <p className="text-label-sm text-foreground/70">{t('web.settings.ai.noWorkspaces')}</p>}
          {workspaces?.map(ws => (
            <label key={ws.id} className="flex items-center gap-2 text-label-sm">
              <input
                type="checkbox"
                checked={form.workspaceIds.includes(ws.id)}
                disabled={busy}
                onChange={event => onChange({ workspaceIds: event.target.checked ? [...form.workspaceIds, ws.id] : form.workspaceIds.filter(wsId => wsId !== ws.id) })}
                data-ai-workspace={ws.name}
              />
              <span className="break-all">{ws.name}</span>
            </label>
          ))}
          {unknown.map(wsId => (
            <label key={wsId} className="flex items-center gap-2 text-label-sm text-foreground/70">
              <input type="checkbox" checked disabled={busy} onChange={() => onChange({ workspaceIds: form.workspaceIds.filter(other => other !== wsId) })} />
              {t('web.settings.ai.otherWorkspace', { id: wsId.slice(0, 8) })}
            </label>
          ))}
        </div>
      )}
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive" data-ai-error="workspaceIds">{error}</p>}
    </fieldset>
  )
}

/** Said while the provider is asked whether it takes the key. */
function Asking({ name }: { name: string }) {
  const { t } = useTranslation()
  return <p role="status" className="text-label-sm text-foreground/80" data-ai-key-check="asking">{t('web.settings.ai.check.asking', { name })}</p>
}

export interface ReplaceKeyDialogProps {
  connection: AiConnection
  /** Opened because the provider refused the key that was just entered with the connection. */
  refused?: AiKeyCheck | null
  /** `check`: what the provider said of the new key; null when nobody was asked. */
  onSaved(connection: AiConnection, check: AiKeyCheck | null): void
  onClose(): void
}

/** Replace key: the new key replaces the old one at once; neither can be read back. */
export function ReplaceKeyDialog({ connection, refused = null, onSaved, onClose }: ReplaceKeyDialogProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [apiKey, setApiKey] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AiProblem | null>(null)
  // The key was replaced, and what its provider said of it: a refused one keeps the dialog open for the next
  const [replaced, setReplaced] = useState<AiConnection | null>(null)
  const [refusal, setRefusal] = useState<AiKeyCheck | null>(refused)
  const finished = useRef(false)
  const field = useRef<HTMLInputElement>(null)
  const keyProblem = apiKeyProblem(apiKey)
  const isRefused = refusal !== null && apiKey === ''
  const shown: FieldProblem | null = isRefused ? { key: 'web.settings.ai.check.otherKey', values: { name: connection.name } } : touched ? keyProblem : null
  const isAsking = busy && replaced !== null
  // The dialog opened by itself for another key, or found the next one wrong too: the field is where to go on
  useLayoutEffect(() => { if (refusal && !busy) field.current?.focus() }, [refusal, busy])

  function finish(stored: AiConnection, check: AiKeyCheck | null) {
    if (finished.current) return
    finished.current = true
    onSaved(stored, check)
  }

  function close() {
    if (busy && !isAsking) return
    setApiKey('')
    if (replaced) finish(replaced, isAsking ? null : refusal)
    else onClose()
  }

  async function save() {
    if (busy) return
    if (keyProblem) {
      setTouched(true)
      return
    }
    setBusy(true)
    setProblem(null)
    setRefusal(null)
    setReplaced(null)
    try {
      const answer = await platform.call('ai.connections.rotateKey', { params: { orgId: org.orgId, connectionId: connection.id }, body: { apiKey } })
      setApiKey('')
      setTouched(false)
      setReplaced(answer.connection)
      const check = await checkKey(org.orgId, connection.id)
      if (check?.result === 'credentials' && !finished.current) setRefusal(check)
      else finish(answer.connection, check)
    } catch (error) {
      const found = aiProblem(error)
      if (!found.silent) setProblem(found)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'ai')
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="replace-ai-key"
      title={t(refused ? 'web.settings.ai.check.refusedTitle' : 'web.settings.ai.replaceKeyTitle', { name: connection.name })}
      description={<p>{t(refused ? 'web.settings.ai.check.refusedDescription' : 'web.settings.ai.replaceKeyDescription')}</p>}
      busy={busy && !isAsking}
      onClose={close}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={close} disabled={busy && !isAsking} data-ai-key-later={refused || replaced ? '' : undefined}>
            {t(isAsking ? 'web.settings.ai.check.skip' : refused || replaced ? 'web.settings.ai.check.later' : 'cloud.common.cancel')}
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy}>
            {t(isAsking ? 'web.settings.ai.check.trying' : busy ? 'web.settings.ai.saving' : 'web.settings.ai.replaceKey')}
          </PrimaryButton>
        </>
      }
    >
      <Field id={`${id}-key`} label={t('web.settings.ai.newKey')} hint={t('web.settings.ai.apiKeyHint')} error={shown ? t(shown.key, shown.values) : (problem?.fieldReasons?.apiKey ? t(problem.fieldReasons.apiKey.key) : null)}>
        {described => (
          <input
            id={`${id}-key`}
            ref={field}
            type="password"
            value={apiKey}
            disabled={busy}
            {...KEY_FIELD}
            aria-invalid={shown ? true : undefined}
            aria-describedby={described}
            data-ai-field="newKey"
            onChange={(event) => {
              setApiKey(event.target.value)
              setTouched(true)
              if (problem) setProblem(null)
            }}
            className={`h-9 font-mono ${INPUT} ${shown ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
          />
        )}
      </Field>
      {isAsking && <Asking name={connection.name} />}
      {problem && !problem.fieldReasons && <ProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}

/** A labelled control with its hint and error linked by `aria-describedby`. */
function Field({ id, label, hint, error, children }: {
  id: string
  label: string
  hint?: string
  error: string | null
  children(describedBy: string | undefined): ReactNode
}) {
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {children(described)}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/65">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive" data-ai-error="">{error}</p>}
    </div>
  )
}
