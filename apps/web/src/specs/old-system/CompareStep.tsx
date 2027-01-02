/** OLD-1: the comparison with the old handbook (RUL-9), and saying which one it is. What it found stands on its own page. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type OldSpecPlan, type OldSpecPlans, type OldSystem, type OldSystemView, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { codeOf } from '../../shell/errors'
import { NotRead, notRead } from '../components/choices'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_LINK_WRAP } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { KindBars } from '../old-specs/KindBars'
import { oldSpecsProblem, oldSpecsSearch, placeGroups, placeName, placeValue, type OldSpecsProblem, type OldSpecsQuery } from '../old-specs/model'
import { PlanSummary } from '../old-specs/PlanView'
import { StartDialog } from '../old-specs/StartDialog'
import { describedBy, Field } from '../parity/parts'
import { forOldSystem, knowledgePath, oldSpecsPlanPath } from '../paths'
import { Fact, Facts } from './Facts'
import { giveFolder, readLooseFiles, type LooseFile } from './loose-files'
import { stepOf } from './model'
import { NewHandbook } from './NewHandbook'
import type { SpecsProblem } from '../specs-errors'
import { RESTING_REFRESH_MS, WORKING_REFRESH_MS, type ProjectParams } from './useOldSystem'

/** A comparison of the project in the list, beside the folders and sources with old documents. */
const PLAN = 'plan:'
/** A file of Knowledge that lies in no folder yet: it gets one. */
const FILE = 'file:'

export function HandbookForm({ client, params, project, orgSlug, systemId, now, handbooks, onClose, onSaved }: {
  client: SpecsClient
  params: ProjectParams
  project: Pick<SpecProjectDetail, 'key'>
  orgSlug: string
  systemId: string
  /** The comparison that the system has now. */
  now: string | null
  handbooks: OldSystemView['handbooks']
  /** Null: there is nothing behind it to go back to. */
  onClose: (() => void) | null
  onSaved(view: OldSystemView): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId, projectId } = params
  const [there, setThere] = useState<OldSpecPlans | null>(null)
  const [loose, setLoose] = useState<LooseFile[]>([])
  /** The files could not be read: the rest can still be chosen. */
  const [looseProblem, setLooseProblem] = useState<SpecsProblem | null>(null)
  /** Those that were added here: they are in the list before it is read again. */
  const [added, setAdded] = useState<LooseFile[]>([])
  const [unread, setUnread] = useState<OldSpecsProblem | null>(null)
  const read = useCallback(
    () =>
      Promise.all([
        client.call('specs.oldSpecs.list', { params: { orgId, projectId } }),
        // without them the folders and sources can still be chosen
        readLooseFiles(client, { orgId, projectId }).then((files) => ({ files, problem: null }), (error: unknown) => ({ files: [], problem: notRead('files', error) })),
      ]).then(
        ([plans, { files, problem }]) => {
          const isOffered = plans.enabled && plans.mayRun
          setThere(plans)
          setLoose(isOffered ? files : [])
          setLooseProblem(isOffered ? problem : null)
          setUnread(null)
        },
        (error: unknown) => setUnread(oldSpecsProblem(error)),
      ),
    [client, orgId, projectId],
  )
  useEffect(() => void read(), [read])
  const { busy, problem, send } = useSendOf(oldSpecsProblem, () => void read())
  const [chosen, setChosen] = useState('')
  const [touched, setTouched] = useState(false)
  const others = handbooks.filter((h) => h.id !== now)
  const places = there?.mayRun ? there.places : []
  const files = [...loose, ...added.filter((a) => !loose.some((f) => f.id === a.id))]
  const values = [...others.map((h) => `${PLAN}${h.id}`), ...places.map(placeValue), ...files.map((f) => `${FILE}${f.id}`), ...(now ? [PLAN] : [])]
  const value = values.includes(chosen) ? chosen : ''
  const fault = touched && value === '' ? t('specs.oldSpecs.place.missing') : null
  const save = () => {
    setTouched(true)
    if (value === '') return void document.getElementById(id)?.focus()
    void send(async () => {
      let handbookId: string | null = value.startsWith(PLAN) ? value.slice(PLAN.length) || null : ''
      if (handbookId === '') {
        const file = files.find((f) => value === `${FILE}${f.id}`)
        const place = file ? { kind: 'folder' as const, id: await giveFolder(client, params, file) } : places.find((p) => placeValue(p) === value)!
        // it is a folder like any other from now on, whatever comes after
        if (file) {
          setAdded((all) => all.filter((f) => f.id !== file.id))
          await read().then(() => setChosen(placeValue(place)))
        }
        try {
          handbookId = (await client.call('specs.oldSpecs.create', { params, body: { place: { kind: place.kind, id: place.id } } }, { idempotencyKey: createIdempotencyKey() })).id
        } catch (error) {
          // it is compared already: that comparison is the one
          const { planId } = oldSpecsProblem(error)
          if (!planId) throw error
          handbookId = planId
        }
      }
      onSaved(await client.call('specs.oldSystem.update', { params: { ...params, systemId }, body: { handbookId } }))
    })
  }
  if (!there) return unread ? <SpecsProblemNotice problem={unread} onRetry={() => void read()} /> : <SkeletonRows rows={2} label={t('specs.oldSpecs.loading')} />
  const isEmpty = values.length === 0
  const adding = there.enabled && there.mayRun && (
    <NewHandbook
      client={client}
      params={params}
      more={!isEmpty}
      onRead={(file) => {
        setAdded((all) => [...all.filter((f) => f.id !== file.id), file])
        setChosen(`${FILE}${file.id}`)
      }}
    />
  )
  return (
    <div className="flex min-w-0 max-w-xl flex-col gap-4" data-old-handbook-none={isEmpty ? '' : undefined}>
      <NotRead choices={{ problem: looseProblem, again: () => void read() }} />
      {isEmpty ? looseProblem === null && (
        <p className="text-label-sm">{t(there.enabled ? 'specs.oldSystem.compare.none' : 'specs.oldSpecs.off')}</p>
      ) : (
        <form
          noValidate
          className="flex min-w-0 flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            save()
          }}
          data-old-handbook-form=""
        >
          <Field id={id} label={t('specs.oldSystem.compare.which')} hint={t(value.startsWith(FILE) ? 'specs.oldSystem.compare.looseHint' : 'specs.oldSystem.compare.hint')} fault={fault}>
            <select id={id} className={`${SPECS_FIELD} truncate`} value={value} disabled={busy} onChange={(event) => setChosen(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, true, fault !== null)}>
              <option value="">{t('specs.oldSpecs.place.choose')}</option>
              {others.length > 0 && <optgroup label={t('specs.oldSystem.compare.there')}>{others.map((h) => <option key={h.id} value={`${PLAN}${h.id}`}>{h.name}</option>)}</optgroup>}
              {placeGroups(places).map((g) => (
                <optgroup key={g.key} label={t(g.key)}>
                  {g.places.map((p) => <option key={placeValue(p)} value={placeValue(p)}>{t('specs.oldSpecs.place.option', { name: placeName(p), count: p.files, number: formatNumber(p.files) })}</option>)}
                </optgroup>
              ))}
              {files.length > 0 && <optgroup label={t('specs.oldSystem.compare.loose')}>{files.map((f) => <option key={f.id} value={`${FILE}${f.id}`}>{f.name}</option>)}</optgroup>}
              {now && <option value={PLAN}>{t('specs.oldSystem.compare.without')}</option>}
            </select>
          </Field>
          <SpecsProblemNotice problem={problem} />
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-old-handbook-save="">{t(busy ? 'specs.oldSystem.edit.busy' : now ? 'specs.oldSystem.edit.save' : 'specs.oldSystem.compare.add')}</PrimaryButton>
            {onClose && <SecondaryButton disabled={busy} onClick={onClose}>{t('specs.project.cancel')}</SecondaryButton>}
          </div>
        </form>
      )}
      {adding}
      {isEmpty && there.enabled && (
        <div className="flex min-w-0 flex-col items-start gap-1 text-label-sm">
          <p className="text-foreground/70">{t('specs.oldSystem.compare.noneHow')}</p>
          <ShellLink href={knowledgePath(orgSlug, project.key)} className={SPECS_LINK_WRAP}>{t('specs.oldSystem.compare.addFirst')}</ShellLink>
        </div>
      )}
    </div>
  )
}

function Comparison({ client, params, planId, href, seq, isStarting, isOffered, onStarting, onChanged }: { client: SpecsClient; params: ProjectParams; planId: string; href: string; seq: number; isStarting: boolean; /** The page has the button for it above the cards. */ isOffered: boolean; onStarting(planId: string | null): void; onChanged(): void }) {
  const { t } = useTranslation()
  const { orgId, projectId } = params
  const [plan, setPlan] = useState<OldSpecPlan | null>(null)
  const [unread, setUnread] = useState<OldSpecsProblem | null>(null)
  const round = useRef(0)
  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.oldSpecs.get', { params: { orgId, projectId, planId } })
      if (mine !== round.current) return
      setPlan(answer)
      setUnread(null)
    } catch (error) {
      if (mine !== round.current) return
      setUnread(oldSpecsProblem(error))
      // somebody deleted it: what the page has is nothing to act on any more
      if (codeOf(error) === 'not_found') setPlan(null)
    }
  }, [client, orgId, projectId, planId])
  useEffect(() => {
    void read()
    return () => {
      round.current += 1
    }
  }, [read, seq])
  usePeriodicRefresh(() => void read(), plan?.state === 'running' ? WORKING_REFRESH_MS : RESTING_REFRESH_MS)
  const { busy, problem, send } = useSendOf(oldSpecsProblem, () => void read())
  const take = (next: OldSpecPlan) => {
    round.current += 1
    setPlan(next)
    onChanged()
  }
  if (!plan) return unread ? <SpecsProblemNotice problem={unread} onRetry={() => void read()} /> : <SkeletonRows rows={4} label={t('specs.oldSpecs.loading')} />
  return (
    <>
      {unread && <SpecsProblemNotice problem={unread} onRetry={() => void read()} />}
      {/* deleting it is for its own page: another system may be compared with it too */}
      <PlanSummary projectId={projectId} plan={{ ...plan, allowed: plan.allowed.filter((a) => a !== 'delete' && !(isOffered && a === 'start')) }} busy={busy} onStart={() => onStarting(planId)} onStop={() => void send(async () => take(await client.call('specs.oldSpecs.stop', { params: { orgId, projectId, planId } })))} onDelete={() => {}} />
      <SpecsProblemNotice problem={problem} />
      <ShellLink href={href} className={`w-fit text-label-sm ${SPECS_LINK_WRAP}`} data-old-step-more="">{t('specs.oldSystem.compare.more')}</ShellLink>
      {isStarting && plan.allowed.includes('start') && (
        <StartDialog
          client={client}
          params={{ orgId, projectId, planId }}
          plan={plan}
          onClose={() => onStarting(null)}
          onStale={() => void read()}
          onStarted={(next) => {
            onStarting(null)
            take(next)
          }}
        />
      )}
    </>
  )
}

export function CompareStep({ client, params, project, orgSlug, system, handbooks, mayChange, seq, starting, offered, onStarting, onSaved, onChanged }: {
  client: SpecsClient
  params: ProjectParams
  project: Pick<SpecProjectDetail, 'key'>
  orgSlug: string
  system: Pick<OldSystem, 'id' | 'steps'>
  handbooks: OldSystemView['handbooks']
  mayChange: boolean
  seq: number
  /** The comparison for which the page asks what it may cost. */
  starting: string | null
  offered: string | null
  onStarting(planId: string | null): void
  onSaved(view: OldSystemView): void
  onChanged(): void
}) {
  const { t } = useTranslation()
  const numbers = stepOf(system, 'compare').numbers
  const planId = numbers?.planId ?? null
  const [isOther, setOther] = useState(false)
  const form = (onClose: (() => void) | null) => (
    <HandbookForm
      client={client}
      params={params}
      project={project}
      orgSlug={orgSlug}
      systemId={system.id}
      now={planId}
      handbooks={handbooks}
      onClose={onClose}
      onSaved={(view) => {
        setOther(false)
        onSaved(view)
      }}
    />
  )
  if (!planId) return mayChange ? form(null) : null
  // the page of the comparison leads back to this system
  const listOf = (q: Partial<OldSpecsQuery>) => `${oldSpecsPlanPath(orgSlug, project.key, planId)}${oldSpecsSearch({ show: 'differs', ...q }, forOldSystem(system.id))}`
  return (
    <div className="flex min-w-0 flex-col gap-4" data-old-compare={planId}>
      <Facts>
        <Fact name="handbook" label={t('specs.oldSystem.compare.handbook')}><bdi>{numbers!.name}</bdi></Fact>
        <Fact name="compared" label={t('specs.oldSystem.compare.compared')}>{t('specs.oldSystem.compare.of', { done: formatNumber(numbers!.compared), all: formatNumber(numbers!.files) })}</Fact>
        {numbers!.rules && <Fact name="rules" label={t('specs.oldSystem.compare.rules')}>{t('specs.oldSystem.compare.of', { done: formatNumber(numbers!.rules.looked), all: formatNumber(numbers!.rules.all) })}</Fact>}
      </Facts>
      {numbers!.compared > 0 && <KindBars kinds={numbers!.kinds} same={numbers!.same} hrefOf={(kind, state) => listOf({ kind, state })} />}
      <Comparison key={planId} client={client} params={params} planId={planId} href={listOf({})} seq={seq} isStarting={starting === planId} isOffered={offered === planId} onStarting={onStarting} onChanged={onChanged} />
      {mayChange && (isOther ? form(() => setOther(false)) : <SecondaryButton className="self-start" onClick={() => setOther(true)} data-old-handbook-other="">{t('specs.oldSystem.compare.other')}</SecondaryButton>)}
    </div>
  )
}
