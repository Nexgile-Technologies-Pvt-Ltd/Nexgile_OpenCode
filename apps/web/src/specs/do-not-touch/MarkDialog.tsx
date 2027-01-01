/**
 * **Mark as do not touch** (MAP-5): what must stay, why, who relies on it, where it is, and until when. An editor's entry stays at once; one of
 * somebody who may only comment waits for an editor, and the form says so. It is an oddity as every other (docs/specs/oddities.md).
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, OPEN_POINT_LIMITS, type CreateOpenPointBody, type SpecProjectDetail } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { toast } from '@/lib/host-toast'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { PeopleNotRead } from '../components/lists-not-read'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { TextArea, tooLong } from '../open-points/dialogs'
import { dueFault, pointProblem, pointRights, today, type PointProblem } from '../open-points/model'
import { LineField, oneLine } from '../open-points/OddityDialogs'
import { FIELD, OwnerOptions, PointProblemNotice, useMembers } from '../open-points/parts'
import { PlaceFields, refusedPlaces } from '../open-points/PlaceFields'
import { emptyPlace, placeBodies, placeOf, placesSound, type PlaceValues } from '../open-points/places'
import { openPointPath } from '../paths'
import { Submitter } from '../submission'
import type { MarkedPlace, ToMark } from './marking'

const L = OPEN_POINT_LIMITS
const valuesOf = ({ path, repository = '', lineFrom = null, lineTo = null }: MarkedPlace): PlaceValues => placeOf({ path, repository, lineFrom, lineTo })

export interface MarkDialogProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  asked: ToMark
  onClose(): void
}

export function MarkDialog({ org, project, client, asked, onClose }: MarkDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const me = useSession().session?.user.id ?? ''
  const members = useMembers(org, project.id, client)
  const rights = pointRights(project.allowed)
  const at = { orgId: org.orgId, orgSlug: org.slug, projectKey: project.key }
  const [texts, setTexts] = useState({ title: asked.title ?? '', why: '', reliedOnBy: '' })
  const [places, setPlaces] = useState<PlaceValues[]>(() => (asked.places.length > 0 ? asked.places.map(valuesOf) : [emptyPlace()]))
  const [until, setUntil] = useState('')
  const [ownerId, setOwnerId] = useState(me)
  const [isTried, setTried] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PointProblem | null>(null)
  /** The places as they were sent, so that a refusal is said under its own. */
  const [sent, setSent] = useState<readonly string[]>([])
  const area = useRef<HTMLDivElement>(null)
  const isOpen = useRef(true)
  useEffect(() => {
    isOpen.current = true
    return () => {
      isOpen.current = false
    }
  }, [])
  // after the dialog itself has given the focus back
  useLayoutEffect(() => () => void (asked.back && queueMicrotask(asked.back)), [asked])
  const submitter = useMemo(() => new Submitter((body: CreateOpenPointBody, idempotencyKey) => client.call('specs.openPoints.create', { params: { orgId: org.orgId, projectId: project.id }, body }, { idempotencyKey }), createIdempotencyKey), [client, org.orgId, project.id])

  const fault = (text: string, max: number, missing?: string) => (missing && text.trim() === '' ? t(missing) : tooLong(text, max) ? t('specs.sources.add.tooLong', { max }) : null)
  const faults = { title: fault(texts.title, L.titleChars, 'specs.doNotTouch.mark.whatMissing'), why: fault(texts.why, L.reasonChars, 'specs.doNotTouch.mark.whyMissing'), reliedOnBy: fault(texts.reliedOnBy, L.reliedOnByChars) }
  const day = dueFault(until, serverNow())
  const change = (next: Partial<typeof texts>) => {
    setProblem(null)
    setTexts((now) => ({ ...now, ...next }))
  }
  /** The first field that is not right, in the order of the form. */
  const focusFault = () => focusSoon(() => area.current?.querySelector<HTMLElement>('[aria-invalid="true"]'))

  const submit = async (evenIfThere = false) => {
    setTried(true)
    if (faults.title || faults.why || faults.reliedOnBy || day || !placesSound(places)) return focusFault()
    const { code, ids } = placeBodies(places)
    const why = texts.why.trim()
    setBusy(true)
    setProblem(null)
    setSent(ids)
    const outcome = await submitter.submit({
      kind: 'oddity',
      title: oneLine(texts.title),
      ...(rights.edit ? { keep: { reason: why } } : { note: why }),
      ...(texts.reliedOnBy.trim() ? { reliedOnBy: texts.reliedOnBy.trim() } : {}),
      ...(code.length > 0 ? { code } : {}),
      ...(ownerId ? { ownerId } : {}),
      ...(until ? { dueOn: until } : {}),
      ...(asked.documentId ? { links: [{ documentId: asked.documentId }] } : {}),
      ...(evenIfThere ? { evenIfThere: true } : {}),
    })
    if (outcome.kind === 'busy') return
    if (outcome.kind === 'done') {
      const { number, key } = outcome.value.point
      toast.success(t(rights.edit ? 'specs.doNotTouch.mark.done' : 'specs.doNotTouch.mark.doneAsks'), { action: { label: t('specs.openPoints.errors.openIt', { key }), onClick: () => navigateShell(openPointPath(org.slug, project.key, number)) } })
      if (isOpen.current) onClose()
      return
    }
    if (!isOpen.current) return
    setBusy(false)
    const found = pointProblem(outcome.error)
    setProblem(found)
    if (found.places) focusFault()
  }

  return (
    <SettingsDialog
      name="mark-do-not-touch"
      title={t('specs.doNotTouch.mark.action')}
      description={<p>{t(rights.edit ? 'specs.doNotTouch.mark.intro' : 'specs.doNotTouch.mark.introAsks')}</p>}
      wide="lg"
      scrollBody
      busy={isBusy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isBusy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy} aria-busy={isBusy || undefined} data-point-submit="">{t(isBusy ? 'specs.openPoints.add.adding' : 'specs.doNotTouch.mark.submit')}</PrimaryButton>
        </>
      }
    >
      <div ref={area} className="flex min-w-0 flex-col gap-4">
        <LineField name="title" autoFocus={!asked.title} label={t('specs.doNotTouch.mark.what')} hint={t('specs.doNotTouch.mark.whatHint')} value={texts.title} fault={isTried ? faults.title : null} busy={isBusy} onChange={(title) => change({ title })} />
        <TextArea name="why" rows={2} autoFocus={!!asked.title} label={t('specs.doNotTouch.mark.why')} hint={t('specs.doNotTouch.mark.whyHint')} value={texts.why} fault={isTried ? faults.why : null} busy={isBusy} onChange={(why) => change({ why })} />
        <TextArea name="relied-on-by" rows={1} label={t('specs.oddities.reliedOnBy.label')} hint={t('specs.oddities.reliedOnBy.hint')} value={texts.reliedOnBy} fault={isTried ? faults.reliedOnBy : null} busy={isBusy} onChange={(reliedOnBy) => change({ reliedOnBy })} />
        <PlaceFields
          client={client}
          at={at}
          projectId={project.id}
          places={places}
          tried={isTried}
          busy={isBusy}
          refused={refusedPlaces(problem?.places, sent, t)}
          onChange={(next) => {
            setProblem(null)
            setPlaces(next)
          }}
        />
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-until`} className="text-label-sm font-medium">{t('specs.oddities.until.keepLabel')}</label>
            <input id={`${id}-until`} type="date" min={today(serverNow())} value={until} disabled={isBusy} aria-invalid={isTried && day ? true : undefined} aria-describedby={`${id}-until-${isTried && day ? 'fault' : 'hint'}`} onChange={(e) => setUntil(e.target.value)} className={FIELD} data-point-due-input="" />
            {isTried && day ? <p id={`${id}-until-fault`} role="alert" className="text-label-sm text-destructive">{t(day)}</p> : <p id={`${id}-until-hint`} className="text-label-sm text-foreground/70">{t('specs.doNotTouch.mark.untilHint')}</p>}
          </div>
          {!org.personal && <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-owner`} className="text-label-sm font-medium">{t('specs.doNotTouch.mark.owner')}</label>
            <select id={`${id}-owner`} value={ownerId} disabled={isBusy} aria-describedby={`${id}-owner-hint`} onChange={(e) => setOwnerId(e.target.value)} className={FIELD} data-point-owner-select="">
              <OwnerOptions members={members} me={me} value={ownerId} others={rights.edit} />
            </select>
            <p id={`${id}-owner-hint`} className="text-label-sm text-foreground/70">{t('specs.doNotTouch.mark.ownerHint')}</p>
          </div>}
        </div>
        {!org.personal && <PeopleNotRead client={client} orgId={org.orgId} projectId={project.id} />}
        <PointProblemNotice about="oddity" problem={problem} at={at} busy={isBusy} onAddAnyway={() => void submit(true)} />
      </div>
    </SettingsDialog>
  )
}
