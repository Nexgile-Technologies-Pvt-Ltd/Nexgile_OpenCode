/**
 * DFT-5: "Looks after this", above the name of a spec, a feature and a design page: who is asked first when the code or another document says
 * something else, and why it is them. Whoever may edit the page chooses somebody, or nobody in particular; then it is the last person who
 * agreed to the page, else who made it (docs/specs/drift-checks.md, "Who is asked"). It follows approvals and changes of others by itself.
 *
 * On a feature and on a design it is one of the facts of the page (`features/FeatureFacts.tsx`), which read it once with
 * `useLookedAfter` for their line and for what opens below it (PGE-5).
 *
 * Nothing stands there for a guest and for somebody of a part of the project, who are not told of the others, in a personal space, where
 * nobody else is, nor while differences are switched off.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { User } from 'lucide-react'
import type { LookedAfter, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import { useKeptRoom } from '../components/kept-room'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK_ACTION } from '../components/specs-styles'
import { useQuietRead, type ReadState } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { seesLess } from '../permissions'
import type { SpecsProblem } from '../specs-errors'
import { PersonForm, personProblem, PRESS } from './PersonForm'

type T = (key: string, values?: Record<string, unknown>) => string

export interface LooksAfterThisProps {
  client: SpecsClient
  orgId: string
  project: Pick<SpecProjectDetail, 'id' | 'areas' | 'guest'>
  /** Any page of a spec: it has one person for all of them. */
  documentId: string
  /** The room around it, where its place has none. */
  className?: string
}

/** Why it is them: "agreed to this page on 3 Dec 2026". */
export function whyWords({ person, why, at, by }: Pick<LookedAfter, 'person' | 'why' | 'at' | 'by'>, me: string | null, t: T): string {
  const isMe = me !== null && person?.userId === me
  if (why === 'drift_settings') return t(isMe ? 'specs.differences.lookedAfter.driftSettingsYou' : 'specs.differences.lookedAfter.driftSettings')
  if (!at) return ''
  const date = formatDate(at)
  if (why === 'agreed') return t('specs.differences.lookedAfter.agreed', { date })
  if (why === 'made') return t('specs.differences.lookedAfter.made', { date })
  if (!by) return t('specs.differences.lookedAfter.chosen', { date })
  return by.userId !== null && by.userId === me ? t('specs.differences.lookedAfter.chosenByYou', { date }) : t('specs.differences.lookedAfter.chosenBy', { date, by: by.name ?? t('specs.members.unnamed') })
}

export interface LookedAfterRead {
  /** Null: nobody is told here. */
  state: ReadState<LookedAfter | null>
  reload(quiet: boolean): Promise<void>
}

/** Who looks after the page; `documentId` null: it is not asked. */
export function useLookedAfter({ client, orgId, project, documentId }: Omit<LooksAfterThisProps, 'documentId' | 'className'> & { documentId: string | null }): LookedAfterRead {
  const isOn = useFlag('specs.drift_differences', orgId)
  const isAlone = useOptionalCurrentOrg()?.personal === true
  const isTold = isOn && !isAlone && !seesLess(project) && documentId !== null
  const read = useCallback(async () => (isTold ? client.call('specs.differences.lookedAfter', { params: { orgId, documentId } }) : null), [client, documentId, isTold, orgId])
  return useQuietRead<LookedAfter | null>(read, orgId, isTold ? project.id : null)
}

export function LooksAfterThis(props: LooksAfterThisProps) {
  const isOn = useFlag('specs.drift_differences', props.orgId)
  const isAlone = useOptionalCurrentOrg()?.personal === true
  return isOn && !isAlone && !seesLess(props.project) ? <Line key={props.documentId} {...props} /> : null
}

function Line(props: LooksAfterThisProps) {
  return <LookedAfterLine {...props} read={useLookedAfter(props)} />
}

/** `isFact`: what it is about stands before it already. */
export function LookedAfterLine({ client, orgId, project, documentId, className = '', read: { state, reload }, isFact = false }: LooksAfterThisProps & { read: LookedAfterRead; isFact?: boolean }) {
  const { t } = useTranslation()
  const me = useSession().session?.user.id ?? null
  const [isOpen, setOpen] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [done, setDone] = useState('')
  const change = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !isOpen) change.current?.focus()
    wasOpen.current = isOpen
  }, [isOpen])

  // the text of the page stands below it: on a phone the line takes two or three rows, as on the page before
  const box = useRef<HTMLDivElement>(null)
  useKeptRoom(box, isFact || isOpen ? null : `lookedAfter:${project.id}`, state.status === 'loading')

  // beside a page a line that cannot be read just now is no news
  if (state.status !== 'ready') return <div ref={box} className={`min-h-6 max-sm:min-h-21 ${className}`} data-looks-after={state.status} />
  if (state.value === null) return null
  const { person, why, of, mayChange } = state.value
  if (!person && !mayChange) return null
  const isMe = me !== null && person?.userId === me
  const reason = whyWords(state.value, me, t)

  const save = async (userId: string | null) => {
    if (isBusy) return
    setBusy(true)
    setProblem(null)
    setDone('')
    try {
      const now = await client.call('specs.differences.lookAfter', { params: { orgId, documentId }, body: { userId } })
      await reload(true)
      setDone(userId === null || !now.person ? t('specs.differences.lookedAfter.savedNone') : now.person.userId === me ? t('specs.differences.lookedAfter.savedYou') : t('specs.differences.lookedAfter.saved', { name: now.person.name ?? t('specs.members.unnamed') }))
      setOpen(false)
    } catch (error) {
      setProblem(personProblem(error))
      // they may not change it any more, or whom they chose may not answer any more
      await reload(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={box} className={`flex min-w-0 flex-col gap-3 text-label-sm ${className}`} data-looks-after={person?.userId ?? 'nobody'} data-looks-after-why={why ?? ''}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="flex min-w-0 items-start gap-1.5">
          {!isFact && <User aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/70" />}
          <span className="min-w-0 wrap-anywhere">
            {!isFact && <><span className="text-foreground/70">{t('specs.differences.lookedAfter.label')}</span>{' '}</>}
            <span className="font-medium">{!person ? t('specs.differences.lookedAfter.nobody') : isMe ? t('specs.differences.lookedAfter.you') : (person.name ?? t('specs.members.unnamed'))}</span>
            {reason && <span className="text-foreground/70">, {reason}</span>}
          </span>
        </span>
        {mayChange && !isOpen && (
          <button
            ref={change}
            type="button"
            className={`${SPECS_LINK_ACTION} inline-flex min-h-6 items-center max-sm:min-h-11 pointer-coarse:min-h-11`}
            aria-label={person ? t('specs.differences.lookedAfter.changeLabel') : undefined}
            onClick={() => {
              setDone('')
              setProblem(null)
              setOpen(true)
            }}
            data-looks-after-change=""
          >
            {t(person ? 'specs.differences.lookedAfter.change' : 'specs.differences.lookedAfter.choose')}
          </button>
        )}
      </p>
      {isOpen && mayChange && (
        <div className="flex min-w-0 max-w-xl flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-looks-after-form="">
          <p className="text-foreground/80">{t(`specs.differences.lookedAfter.hint.${of}`)}</p>
          <PersonForm
            client={client}
            orgId={orgId}
            project={project}
            label={t('specs.differences.lookedAfter.whom')}
            without={[why === 'chosen' ? (person?.userId ?? null) : null]}
            press={(name) => (name ? t('specs.differences.lookedAfter.send', { name }) : t('specs.differences.lookedAfter.sendNobody'))}
            isBusy={isBusy}
            isLocked={isBusy}
            onCancel={() => setOpen(false)}
            onPress={save}
          >
            {why === 'chosen' && <SecondaryButton className={PRESS} disabled={isBusy} onClick={() => void save(null)} data-looks-after-nobody="">{t('specs.differences.lookedAfter.none')}</SecondaryButton>}
          </PersonForm>
        </div>
      )}
      <SpecsProblemNotice problem={problem} />
      <p role="status" className="sr-only">{done}</p>
    </div>
  )
}
