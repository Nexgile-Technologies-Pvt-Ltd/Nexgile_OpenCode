/**
 * **Pass on** (SGN-9, docs/specs/handover.md): what somebody looks after, in groups with counts, and who takes it: one
 * person for everything or for each group, or nobody, which shows it on the home page of its project. The same dialog
 * removes a member (`mode: 'remove'`), from the organisation or from one project: it shows the list first, and one press removes
 * them and passes the things on.
 *
 * - An organisation's owners and admins see every project (`project: null`), a project's Owners and Admins theirs.
 * - What stayed where it was is listed with the reason, and the rest can go to somebody else at once.
 * - Nothing of a person's private chats is a thing here; the last line says so.
 * - When the list cannot be read, a member can still be removed: taking somebody's access away never waits for it.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { HandoverGroup, HandoverKind, HandoverThing, HandoverThings, PassOnResult, SpecProjectDetail } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useLoaded } from '../../settings/components/use-loaded'
import type { SettingsProblem } from '../../settings/settings-errors'
import { SkeletonRows } from '../components/parts'
import { PersonInput, type PeopleLoad } from '../components/PersonPicker'
import { dayWords } from '../deputies/model'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WhoLeaves } from '../knowledge/private/WhoLeaves'
import { loadOrgPeople } from '../org-people'
import { connectionKey, groupTargetsOf, handoverProblem, KIND_KEYS, KIND_NOTE_KEYS, personMissing, REFUSAL_KEYS, resultLines, TARGET_KEYS, targetsOf, thingsCount, toSend, waitsForLeaving, type Choice, type GroupChoices, type GroupTarget, type HandoverMode, type Target } from './model'

const SELECT = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
const NONE: ReadonlySet<string> = new Set()

export interface PassOnDialogProps {
  client: SpecsClient
  orgId: string
  /** Null: over every project of the organisation. */
  project: Pick<SpecProjectDetail, 'id' | 'name'> | null
  /** A person's id, or `deleted`. */
  from: string
  /** How the page names them. */
  name: string
  mode: HandoverMode
  /** The question of `remove`, which names the address too; what is passed on after that has a title of its own. */
  title?: string
  describe?(error: unknown): SettingsProblem
  /** With `remove`: they take themselves out. */
  isMe?: boolean
  onClose(): void
  /** After each change, before the result is closed. */
  onDone(result: PassOnResult): void
  /** With `remove`: an extra section in the body, e.g. #2419's list of what the person set up, to withdraw here. */
  extra?: ReactNode
}

export function PassOnDialog({ client, orgId, project, from, name, mode: asked, title, describe = handoverProblem, isMe = false, onClose, onDone, extra }: PassOnDialogProps) {
  const { t } = useTranslation()
  const [mode, setMode] = useState(asked)
  const [result, setResult] = useState<PassOnResult | null>(null)
  const [all, setAll] = useState<Choice>({ target: targetsOf(asked)[0]!, person: null })
  const [choices, setChoices] = useState<GroupChoices>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [missing, setMissing] = useState<HandoverKind | 'all' | null>(null)
  const running = useRef(false)
  const people = useOrgPeople(client, orgId)
  const left = mode === 'left'
  const { state, reload } = useLoaded<HandoverThings>(`handover:${orgId}:${project?.id ?? ''}:${from}:${mode}`, () =>
    project
      ? client.call('handover.project.things', { params: { orgId, projectId: project.id, from }, query: { left } })
      : client.call('handover.org.things', { params: { orgId, from }, query: { left } }),
  )
  const groups = state.status === 'ready' ? state.data.groups : []
  const send = toSend(groups, mode, all, choices)

  async function submit() {
    if (running.current || state.status === 'loading') return
    const without = personMissing(groups, mode, all, choices)
    setMissing(without)
    if (without) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const answer = await change()
      onDone(answer)
      // who took themselves out can pass on nothing more here
      if (mode === 'remove' && (isMe || (answer.stayed.length === 0 && !answer.more))) onClose()
      else setResult(answer)
    } catch (error) {
      setProblem(describe(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  async function change(): Promise<PassOnResult> {
    if (mode === 'remove' && state.status === 'error') {
      if (project) await unlessGone(client.call('specs.members.remove', { params: { orgId, projectId: project.id, userId: from } }))
      else await unlessGone(client.call('orgs.members.remove', { params: { orgId, userId: from } }))
      return { passed: 0, asked: 0, nobody: 0, stayed: [], more: false, removed: true }
    }
    const body = { groups: send.groups, left, remove: mode === 'remove' }
    return project ? client.call('handover.project.passOn', { params: { orgId, projectId: project.id, from }, body }) : client.call('handover.org.passOn', { params: { orgId, from }, body })
  }

  /** The rest, for somebody else: the list is read again, and a removed person's things have nobody now. */
  function again() {
    const removed = result?.removed === true
    setResult(null)
    setChoices({})
    setAll({ target: 'person', person: null })
    if (removed) setMode('left')
    else reload()
  }

  if (result) return <ResultDialog result={result} name={name} onAgain={again} onClose={onClose} />

  const nothing = state.status === 'ready' && groups.length === 0
  const Submit = mode === 'remove' ? DangerButton : PrimaryButton
  const mayPress = mode === 'remove' || (state.status === 'ready' && !nothing && (send.count > 0 || personMissing(groups, mode, all, choices) !== null))
  return (
    <SettingsDialog
      name={mode !== 'remove' ? 'pass-on' : project ? 'remove-project-member' : 'remove-member'}
      title={(mode === asked && title) || t(left ? 'specs.handover.titleLeft' : 'specs.handover.title', { name })}
      description={
        <>
          {mode === 'remove' && <p>{t(project ? 'specs.members.removeDescription' : 'web.settings.members.removeDescription')}</p>}
          {mode === 'remove' && <WhoLeaves isMe={isMe} />}
          {state.status === 'ready' && (
            <p className="wrap-anywhere" data-handover-total={thingsCount(groups)}>
              {nothing
                ? t(left ? 'specs.handover.nothingLeft' : 'specs.handover.nothing', { name })
                : t(left ? 'specs.handover.introLeft' : 'specs.handover.intro', { name, count: thingsCount(groups) })}
              {project && !nothing && ` ${t('specs.handover.onlyProject', { project: project.name })}`}
            </p>
          )}
        </>
      }
      wide={nothing && mode === 'remove' ? false : 'lg'}
      scrollBody
      steady={mode !== 'remove' && !nothing && state.status !== 'error'}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t(nothing && mode !== 'remove' ? 'common.close' : 'cloud.common.cancel')}</SecondaryButton>
          {!(nothing && mode !== 'remove') && (
            <Submit type="submit" disabled={busy || !mayPress || state.status === 'loading'} aria-disabled={busy || !mayPress || state.status === 'loading'} data-pass-on-submit="">
              {mode === 'remove'
                ? t(busy ? 'web.settings.members.removing' : 'web.settings.members.remove')
                : busy ? t('specs.handover.passing') : send.count > 0 ? t('specs.handover.submit', { count: send.count }) : t('specs.handover.submitNone')}
            </Submit>
          )}
        </>
      }
    >
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.handover.loading')} />}
      {state.status === 'error' && (
        <div className="flex flex-col items-start gap-2" data-handover-failed="">
          <ProblemNotice problem={describe(state.error)} />
          {mode === 'remove' && <p className="text-label-sm">{t('specs.handover.removeAnyway')}</p>}
          <SecondaryButton onClick={reload}>{t('cloud.common.retry')}</SecondaryButton>
        </div>
      )}
      {state.status === 'ready' && groups.length > 0 && (
        <PassOnForm
          groups={groups}
          mode={mode}
          name={name}
          people={people}
          exclude={asked === 'left' ? NONE : new Set([from])}
          all={all}
          choices={choices}
          missing={missing}
          busy={busy}
          onAll={choice => { setAll(choice); setMissing(null) }}
          onGroup={(kind, choice) => { setChoices(now => ({ ...now, [kind]: choice })); setMissing(null) }}
        />
      )}
      <ProblemNotice problem={problem} />
      {mode === 'remove' && extra}
    </SettingsDialog>
  )
}

function useOrgPeople(client: SpecsClient, orgId: string): PeopleLoad {
  const [people, setPeople] = useState<PeopleLoad>({ status: 'loading' })
  useEffect(() => {
    let over = false
    setPeople({ status: 'loading' })
    loadOrgPeople(client, orgId).then(
      value => { if (!over) setPeople({ status: 'ready', value }) },
      error => { if (!over) setPeople({ status: 'error', error }) },
    )
    return () => {
      over = true
    }
  }, [client, orgId])
  return people
}

export interface PassOnFormProps {
  groups: readonly HandoverGroup[]
  mode: HandoverMode
  name: string
  people: PeopleLoad
  /** Who is not offered: the person themself, while they are a member. */
  exclude: ReadonlySet<string>
  all: Choice
  choices: GroupChoices
  /** Where a person has to be chosen first. */
  missing: HandoverKind | 'all' | null
  busy: boolean
  onAll(choice: Choice): void
  onGroup(kind: HandoverKind, choice: Choice<GroupTarget>): void
}

/** The choice for everything and the groups (component tests render it without a dialog). */
export function PassOnForm({ groups, mode, name, people, exclude, all, choices, missing, busy, onAll, onGroup }: PassOnFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const words = (target: Target) => t(TARGET_KEYS[mode][target], { name })
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="grid min-w-0 gap-3 rounded-lg border border-border bg-sunken p-3 sm:grid-cols-2" data-pass-on-all="">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-all`} className="text-label-sm font-medium">{t('specs.handover.everything')}</label>
          <select id={`${id}-all`} value={all.target} disabled={busy} onChange={event => onAll({ ...all, target: event.target.value as Target })} className={SELECT}>
            {targetsOf(mode).map(target => <option key={target} value={target}>{words(target)}</option>)}
          </select>
        </div>
        {all.target === 'person' && (
          <PersonInput label={t('specs.handover.newPerson')} people={people} exclude={exclude} busy={busy} value={all.person} onChange={person => onAll({ ...all, person })} problem={missing === 'all' ? t('specs.handover.choosePerson') : undefined} />
        )}
      </div>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border" data-handover-groups="">
        {groups.map(group => (
          <GroupRow
            key={group.kind}
            group={group}
            mode={mode}
            name={name}
            people={people}
            exclude={exclude}
            choice={choices[group.kind] ?? { target: 'same', person: null }}
            missing={missing === group.kind}
            busy={busy}
            onChange={choice => onGroup(group.kind, choice)}
          />
        ))}
      </ul>
      <p className="text-label-sm text-foreground/70">{t('specs.handover.privateChats')}</p>
    </div>
  )
}

function GroupRow({ group, mode, name, people, exclude, choice, missing, busy, onChange }: { group: HandoverGroup; mode: HandoverMode; name: string; people: PeopleLoad; exclude: ReadonlySet<string>; choice: Choice<GroupTarget>; missing: boolean; busy: boolean; onChange(choice: Choice<GroupTarget>): void }) {
  const { t, i18n } = useTranslation()
  const targets = groupTargetsOf(group, mode)
  const what = t(KIND_KEYS[group.kind], { count: group.count })
  const note = KIND_NOTE_KEYS[group.kind]
  const more = group.count - group.items.length
  // a connection has no key of its own: what it leads to stands behind its name, and the last day behind whom somebody stands in for
  const ref = (thing: HandoverThing) => (group.kind === 'connection' || group.kind === 'deputy' ? null : thing.ref)
  const connectionOf = (thing: HandoverThing) => {
    const key = group.kind === 'connection' ? connectionKey(thing.ref) : null
    return key && t(key)
  }
  return (
    <li className="grid min-w-0 gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)] sm:gap-4" data-handover-group={group.kind} data-handover-count={group.count}>
      <div className="min-w-0">
        <details>
          <summary className="cursor-pointer text-label-sm font-medium wrap-anywhere">{what}</summary>
          <ul role="list" className="mt-2 flex min-w-0 flex-col gap-1.5 ps-4 text-label-sm">
            {group.items.map(thing => (
              <li key={thing.id} className="min-w-0 wrap-anywhere" data-handover-thing="">
                {ref(thing) && <span className="font-medium">{ref(thing)} </span>}
                <span dir="auto">{thing.title ?? (ref(thing) ? '' : t('specs.handover.noTitle'))}</span>
                {connectionOf(thing) && <span className="text-foreground/70"> · {connectionOf(thing)}</span>}
                {group.kind === 'deputy' && thing.ref && <span className="text-foreground/70"> · {t('specs.handover.until', { until: dayWords(thing.ref, i18n.language) })}</span>}
                {thing.project && !thing.ref?.startsWith(`${thing.project.key}-`) && <span className="text-foreground/70"> · {thing.project.key}</span>}
                {thing.asked && <span className="block text-foreground/70">{t('specs.handover.askedAlready', { name: thing.asked.name ?? t('specs.handover.somebody') })}</span>}
              </li>
            ))}
            {more > 0 && <li className="text-foreground/70">{t('specs.handover.moreThings', { count: more })}</li>}
          </ul>
        </details>
        {note && <p className="mt-1 text-label-sm text-foreground/70">{t(note)}</p>}
        {waitsForLeaving(group.kind, mode) && <p className="mt-1 text-label-sm text-foreground/70">{t('specs.handover.notes.workspace', { name })}</p>}
        {mode === 'pass' && !group.nobody && !waitsForLeaving(group.kind, mode) && <p className="mt-1 text-label-sm text-foreground/70">{t('specs.handover.notes.needsSomebody')}</p>}
      </div>
      {targets.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2">
          <select aria-label={t('specs.handover.groupTo', { what })} value={choice.target} disabled={busy} onChange={event => onChange({ ...choice, target: event.target.value as GroupTarget })} className={SELECT} data-handover-to="">
            <option value="same">{t('specs.handover.target.same')}</option>
            {targets.map(target => <option key={target} value={target}>{t(TARGET_KEYS[mode][target], { name })}</option>)}
          </select>
          {choice.target === 'person' && (
            <PersonInput label={t('specs.handover.newPersonFor', { what })} people={people} exclude={exclude} busy={busy} value={choice.person} onChange={person => onChange({ ...choice, person })} problem={missing ? t('specs.handover.choosePerson') : undefined} />
          )}
        </div>
      )}
    </li>
  )
}

/** What happened: how much went where, and what stayed and why. */
export function ResultView({ result }: { result: PassOnResult }) {
  const { t } = useTranslation()
  const lines = resultLines(result)
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm wrap-anywhere" data-handover-result="">
      {lines.length === 0 && !result.removed && <p>{t('specs.handover.result.none')}</p>}
      {lines.map(line => <p key={line.key}>{t(line.key, { count: line.count })}</p>)}
      {result.stayed.length > 0 && (
        <Notice tone="info">
          <span className="font-medium">{t('specs.handover.stayed.title')}</span>
          <ul role="list" className="mt-1 list-disc ps-5">
            {result.stayed.map(stay => (
              <li key={`${stay.kind}:${stay.reason}:${stay.project?.id ?? ''}`} className="wrap-anywhere" data-handover-stayed={stay.kind} data-reason={stay.reason}>
                {stay.project
                  ? t('specs.handover.stayed.inProject', { what: t(KIND_KEYS[stay.kind], { count: stay.count }), project: stay.project.name })
                  : t(KIND_KEYS[stay.kind], { count: stay.count })}
                {': '}
                {t(REFUSAL_KEYS[stay.reason])}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {result.more && <p>{t('specs.handover.result.more')}</p>}
    </div>
  )
}

function ResultDialog({ result, name, onAgain, onClose }: { result: PassOnResult; name: string; onAgain(): void; onClose(): void }) {
  const { t } = useTranslation()
  const rest = result.stayed.length > 0 || result.more
  return (
    <SettingsDialog
      name="pass-on-result"
      title={t(result.removed ? 'specs.handover.result.removed' : 'specs.handover.result.title', { name })}
      onClose={onClose}
      onSubmit={onClose}
      wide
      scrollBody
      actions={
        <>
          {rest && <SecondaryButton onClick={onAgain} data-pass-on-rest="">{t('specs.handover.result.rest')}</SecondaryButton>}
          <PrimaryButton type="submit">{t('web.settings.members.done')}</PrimaryButton>
        </>
      }
    >
      <ResultView result={result} />
    </SettingsDialog>
  )
}
