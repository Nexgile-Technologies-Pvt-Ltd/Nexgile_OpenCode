/**
 * **Publish** beside a creation (SHW-3): its address, who opens it, what was found in it, and the button that puts the newest version online.
 *
 * What is chosen here waits for a button: an address that people have already must not open to more of them by a slip.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ExternalLink, TriangleAlert } from 'lucide-react'
import { memberAllows, type PublicationDetail, type PublicationLook, type PublicationMay } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { steadyNow } from '@nexgile/ui/steady-clock'
import { OLD_MS, onBack } from '../../last-use'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { codeOf, detailString, detailsOf } from '../../shell/errors'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import type { AgentsProblem } from '../agents/agents-errors'
import { CARD, FIELD, LABEL, LINK } from '../looks'
import { NamedPeople, Switch } from '../previews/share-parts'
import { AUDIENCE_KEYS, audiencesFor, changesOf, choiceOf, choiceWithTheirs, daysWithin, dayWords, isHeldBack, linesWords, NEED_KEYS, personalWords, publishProblem, type PublishChoice } from './published-model'
import type { CreationLook } from './use-look'
import type { VisitClient } from './visit'

const SMALL = 'min-h-9 px-3 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11'

export interface PublishCardProps {
  client: VisitClient
  org: CurrentOrg
  userId: string | undefined
  /** Null: the workspace is gone, and the page stays as it is. */
  workspaceId: string | null
  creationId: string
  /** Null: it is not published. */
  detail: PublicationDetail | null
  may: PublicationMay
  creation: CreationLook
  /** The page is another one now, or it was read again. */
  onDetail(detail: PublicationDetail): void
  onEnded(): void
  /** Somebody else ended it while this page stood open. */
  onEndedMeanwhile(): void
  /** Reads it again; null when it is not there any more. */
  readAgain(): Promise<PublicationDetail | null>
}

export function PublishCard({ client, org, userId, workspaceId, creationId, detail, may, creation, onDetail, onEnded, onEndedMeanwhile, readAgain }: PublishCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const publication = detail?.publication ?? null
  const base = choiceOf(publication, may, org.personal)
  const [picked, setPicked] = useState<{ of: PublishChoice; choice: PublishChoice } | null>(null)
  const choice = picked?.choice ?? base
  const [isBusy, setBusy] = useState<'publish' | 'save' | null>(null)
  const busy = useRef(false)
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const [isEnding, setEnding] = useState(false)
  const [isMoving, setMoving] = useState(false)
  const address = useRef<HTMLInputElement>(null)
  const look = creation.state.status === 'ready' ? creation.state.look : null
  /** The look whose personal data the person read. */
  const [seen, setSeen] = useState<string | null>(null)
  const [isAsking, setAsking] = useState<'look' | 'publish' | null>(null)

  const change = (part: Partial<PublishChoice>) => {
    setSaid('')
    setProblem(null)
    setPicked((was) => ({ of: was?.of ?? base, choice: { ...(was?.choice ?? base), ...part } }))
  }
  const settled = (next: PublicationDetail, words: string) => {
    setPicked(null)
    onDetail(next)
    setSaid(words)
  }
  const act = async (what: 'publish' | 'save', work: () => Promise<void>) => {
    if (busy.current) return
    busy.current = true
    setBusy(what)
    setProblem(null)
    setSaid('')
    try {
      await work()
    } catch (error) {
      const why = publishProblem(error)
      if (detailString(error, 'reason') === 'changed_meanwhile') {
        creation.ask(false)
        const theirs = await readAgain().catch(() => null)
        if (theirs && picked) {
          const now = choiceOf(theirs.publication, theirs.may, org.personal)
          setPicked({ of: now, choice: choiceWithTheirs(picked.of, picked.choice, now) })
        }
        if (theirs) onDetail(theirs)
      }
      if (!why.silent) setProblem(why)
    } finally {
      busy.current = false
      setBusy(null)
    }
  }
  // What a colleague published or ended meanwhile stands here for whoever comes back to the page; who is choosing or pressing just now is not disturbed, theirs is joined then
  const isChoosing = picked !== null && JSON.stringify(picked.choice) !== JSON.stringify(picked.of)
  const now = { isOpen: !isChoosing && isBusy === null && !isEnding && !isMoving && isAsking === null, revision: publication?.revision, creation, onDetail, onEndedMeanwhile, readAgain }
  const latest = useRef(now)
  useEffect(() => { latest.current = now })
  const readAt = useRef(0)
  useEffect(() => { readAt.current = steadyNow() }, [detail])
  useEffect(() => {
    let isOver = false
    const off = onBack(() => {
      if (!latest.current.isOpen || steadyNow() - readAt.current < OLD_MS) return
      readAt.current = steadyNow()
      const may = (): boolean => !isOver && latest.current.isOpen
      void latest.current.readAgain().then(
        (theirs) => {
          if (!theirs || !may()) return
          const { revision, creation: { ask }, onDetail: show } = latest.current
          // Theirs may be the version that stands here to be published
          if (theirs.publication.revision !== revision) ask(false)
          setPicked(null)
          show(theirs)
        },
        (error: unknown) => { if (may() && codeOf(error) === 'not_found') latest.current.onEndedMeanwhile() },
      )
    })
    return () => { isOver = true; off() }
  }, [])
  const publish = (hasSeenPersonalData: boolean) => act('publish', async () => {
    if (!look || workspaceId === null) return
    const settings = publication
      ? changesOf(choice, publication) ?? {}
      : {
          audience: choice.audience, days: choice.days, ...(choice.audience === 'people' && { people: choice.people.map(({ userId: one }) => one) }),
          ...(look.keepsData && { visitorsWrite: choice.visitorsWrite }), ...(look.needs.includes('model') && choice.asksModel && { asksModel: true }),
        }
    try {
      const answer = await client.call('publications.publish', {
        params: { orgId: org.orgId, workspaceId }, body: { creationId, version: look.version, sha256: look.sha256, revision: publication?.revision ?? 0, hasSeenPersonalData, ...settings },
      })
      if (answer.state === 'starting') return setProblem({ key: 'cloud.published.problem.starting' })
      const { state: _published, ...next } = answer
      creation.set((was) => ({ ...was, isOut: true }))
      settled(next, t('cloud.published.said.published', { version: next.publication.version }))
    } catch (error) {
      // The platform looks into the finished page as well, and finds what was not in the text
      const { reason, keys, personal } = detailsOf(error) as { reason?: string; keys?: PublicationLook['keys']; personal?: PublicationLook['personal'] }
      if (reason === 'key_found' && keys) return creation.set((was) => ({ ...was, keys }))
      if (reason === 'personal_data' && personal) {
        creation.set((was) => ({ ...was, personal }))
        return setAsking('publish')
      }
      throw error
    }
  })
  const save = () => act('save', async () => {
    const changes = publication && changesOf(choice, publication)
    if (!changes) return
    settled(await client.call('publications.update', { params: { orgId: org.orgId, publicationId: publication.id }, body: { revision: publication.revision, ...changes } }), t('cloud.published.said.saved'))
  })
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(publication!.url)
      setSaid(t('cloud.share.copied'))
    } catch {
      setSaid(t('cloud.share.notCopied'))
      focusSoon(() => address.current)
    }
  }

  const isAsleep = creation.state.status === 'asleep'
  const isChanged = publication !== null && changesOf(choice, publication) !== null
  const isMissingPeople = choice.audience === 'people' && choice.people.length === 0
  const keepsData = look?.keepsData ?? publication?.keepsData ?? false
  const needs = look?.needs ?? publication?.needs ?? []
  const hasNews = look !== null && !look.isOut
  const mayRules = memberAllows(org, 'org.update')
  const rulesHref = `/o/${encodeURIComponent(org.slug)}/settings/published-pages`
  const mayPublish = may.change && workspaceId !== null
  const isForNobody = mayPublish && publication === null && may.audiences.length === 0

  return (
    <section aria-labelledby={`${id}-title`} className={`${CARD} flex flex-col gap-3 px-5 py-4 text-label-sm`} data-publish-card={publication ? 'published' : 'new'}>
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-copy font-semibold">{t('cloud.published.publish.title')}</h2>
        <p className="text-secondary wrap-anywhere">{t(workspaceId === null ? 'cloud.published.publish.noWorkspace' : 'cloud.published.publish.lead')}</p>
      </div>
      {publication && (
        <div className="flex min-w-0 flex-col gap-2">
          <input ref={address} readOnly value={publication.url} aria-label={t('cloud.share.link')} onFocus={(event) => event.target.select()} className={`${FIELD} min-h-9 w-full font-mono text-caption max-sm:min-h-11`} data-published-address="" />
          <div className="flex min-w-0 flex-wrap gap-2">
            <SecondaryButton className={SMALL} onClick={() => void copy()} data-published-copy="">{t('cloud.share.copy')}</SecondaryButton>
            <a href={publication.url} target="_blank" rel="noreferrer" className={`${SECONDARY_BUTTON_CLASS} ${SMALL} gap-1.5`} data-published-open="">
              {t('cloud.share.open')}<ExternalLink aria-hidden="true" className="size-3.5" /><span className="sr-only">{t('cloud.share.newTab')}</span>
            </a>
            {may.change && <SecondaryButton className={SMALL} disabled={isBusy !== null} aria-haspopup="dialog" onClick={() => setMoving(true)} data-published-move="">{t('cloud.published.move.button')}</SecondaryButton>}
          </div>
        </div>
      )}
      {publication && isHeldBack(publication) && <p className="wrap-anywhere rounded-md bg-info-tint px-3 py-2" data-published-held="">{t(publication.opensTo === 'nobody' ? 'cloud.published.held.nobody' : 'cloud.published.held.fewer')}</p>}
      {isForNobody && (
        <p className="wrap-anywhere" data-published-nobody="">
          {t('cloud.published.publish.notAllowed')}{' '}{mayRules && <ShellLink href={rulesHref} className={LINK}>{t('cloud.published.publish.toRules')}</ShellLink>}
        </p>
      )}
      {may.change && !isForNobody && (
        <>
          <fieldset className="flex min-w-0 flex-col gap-0.5" disabled={isBusy !== null}>
            <legend className="sr-only">{t('cloud.published.who.label')}</legend>
            {audiencesFor(org.personal, publication?.audience ?? null).map((one) => {
              const isOffered = may.audiences.includes(one) || one === publication?.audience
              return (
                <div key={one} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <label className={`flex min-h-8 min-w-0 flex-1 basis-32 items-center gap-2 max-sm:min-h-11 pointer-coarse:min-h-11 ${isOffered ? 'cursor-pointer' : 'text-secondary'}`}>
                    <input
                      type="radio" name={`${id}-who`} value={one} checked={choice.audience === one} disabled={!isOffered} aria-describedby={isOffered ? undefined : `${id}-not-${one}`} onChange={() => change({ audience: one })}
                      className="size-4 shrink-0 accent-[var(--accent-solid)]" data-publish-for={one}
                    />
                    <span id={`${id}-for-${one}`} className="min-w-0 wrap-anywhere">{t(AUDIENCE_KEYS[one], { org: org.name })}</span>
                  </label>
                  {!isOffered && (
                    <span id={`${id}-not-${one}`} className="min-w-0 rounded-full bg-foreground/[0.07] px-2.5 py-0.5 text-caption font-medium wrap-anywhere" data-publish-refused={one}>
                      {mayRules ? <ShellLink href={rulesHref} aria-describedby={`${id}-for-${one}`} className="inline-flex items-center underline underline-offset-2 max-sm:min-h-11 pointer-coarse:min-h-11">{t('cloud.published.who.allow')}</ShellLink> : t('cloud.published.who.notAllowed')}
                    </span>
                  )}
                </div>
              )
            })}
          </fieldset>
          {choice.audience === 'people' && (
            <NamedPeople
              place={{ client, orgId: org.orgId, userId }} people={choice.people} isBusy={isBusy !== null}
              onAdd={(person) => change({ people: [...choice.people, { userId: person.userId, displayName: person.displayName }] })}
              onRemove={(one) => change({ people: choice.people.filter((person) => person.userId !== one) })}
            />
          )}
          {keepsData && (
            <Switch id={`${id}-write`} name="write" label={t('cloud.published.write.label')} hint={t('cloud.published.write.hint')} isOn={choice.visitorsWrite} isBusy={isBusy !== null} onChange={(isOn) => change({ visitorsWrite: isOn })} />
          )}
          {needs.includes('model') && (may.asksModel || choice.asksModel
            ? <Switch id={`${id}-model`} name="model" label={t('cloud.published.model.label')} hint={t('cloud.published.model.hint')} isOn={choice.asksModel} isBusy={isBusy !== null} onChange={(isOn) => change({ asksModel: isOn })} />
            : <p className="wrap-anywhere" data-published-need="model">{t('cloud.published.needs.model')}</p>)}
          {needs.filter((one) => one !== 'model').map((one) => <p key={one} className="wrap-anywhere" data-published-need={one}>{t(NEED_KEYS[one as keyof typeof NEED_KEYS])}</p>)}
          <label className="flex min-w-0 flex-wrap items-center gap-2">
            <span className={LABEL}>{t('cloud.published.days.label')}</span>
            <select className={`${FIELD} min-h-9 max-sm:min-h-11`} disabled={isBusy !== null} value={choice.days} onChange={(event) => change({ days: Number(event.target.value) })} data-publish-days="">
              {publication && <option value={0}>{t('cloud.share.until', { until: dayWords(publication.expiresAt, locale) })}</option>}
              {daysWithin(may.days).map((days) => <option key={days} value={days}>{t(publication ? 'cloud.share.daysFromNow' : 'cloud.share.daysLong', { count: days })}</option>)}
            </select>
          </label>
        </>
      )}
      {mayPublish && !isForNobody && <Findings creation={creation} locale={locale} onLook={() => setAsking('look')} />}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {mayPublish && !isForNobody && (hasNews || publication === null) && (
          <PrimaryButton
            className={SMALL} disabled={isBusy !== null || !look || look.keys.length > 0 || isMissingPeople} data-publish-now={look?.version ?? ''}
            onClick={() => (look!.personal.length > 0 && seen !== look!.sha256 ? setAsking('publish') : void publish(look!.personal.length > 0))}
          >
            {isBusy === 'publish' ? t('cloud.published.publish.busy') : look ? t('cloud.published.publish.version', { version: look.version }) : t('cloud.published.publish.title')}
          </PrimaryButton>
        )}
        {may.change && isChanged && <SecondaryButton className={SMALL} disabled={isBusy !== null || isMissingPeople} onClick={() => void save()} data-publish-save="">{t(isBusy === 'save' ? 'cloud.published.publish.saving' : 'cloud.published.publish.save')}</SecondaryButton>}
        {isAsleep && mayPublish && <SecondaryButton className={SMALL} onClick={() => creation.ask(true)} data-publish-wake="">{t('cloud.published.look.wake')}</SecondaryButton>}
        {creation.state.status === 'problem' && !creation.state.isGone && mayPublish && <SecondaryButton className={SMALL} onClick={() => creation.ask(true)} data-publish-again="">{t('web.shell.retry')}</SecondaryButton>}
        {publication && may.end && <SecondaryButton className={SMALL} disabled={isBusy !== null} aria-haspopup="dialog" onClick={() => setEnding(true)} data-unpublish="">{t('cloud.published.end.button')}</SecondaryButton>}
      </div>
      <p role="status" data-press-result="" className="min-h-5 text-secondary wrap-anywhere" data-publish-said="">{said}</p>
      {problem && <p role="alert" className="text-destructive wrap-anywhere" data-publish-problem="">{t(problem.key, problem.values)}</p>}
      {isAsking && look && (
        <PersonalDialog
          look={look} locale={locale} isPublishing={isAsking === 'publish'} onClose={() => setAsking(null)}
          onSeen={async () => {
            setSeen(look.sha256)
            setAsking(null)
            if (isAsking === 'publish') await publish(true)
          }}
        />
      )}
      {isEnding && publication && (
        <ConfirmDialog
          name="unpublish" danger title={t('cloud.published.end.title', { name: publication.title })} description={<p>{t('cloud.published.end.text')}</p>}
          confirmLabel={t('cloud.published.end.button')} busyLabel={t('cloud.published.end.busy')} onClose={() => setEnding(false)} describe={publishProblem}
          onConfirm={async () => {
            await client.call('publications.end', { params: { orgId: org.orgId, publicationId: publication.id } })
            setEnding(false)
            onEnded()
          }}
        />
      )}
      {isMoving && publication && (
        <ConfirmDialog
          name="new-address" title={t('cloud.published.move.title')} description={<p>{t('cloud.published.move.text')}</p>} confirmLabel={t('cloud.published.move.button')} busyLabel={t('cloud.published.publish.saving')}
          onClose={() => setMoving(false)} describe={publishProblem}
          onConfirm={async () => {
            onDetail(await client.call('publications.update', { params: { orgId: org.orgId, publicationId: publication.id }, body: { revision: publication.revision, newAddress: true } }))
            setMoving(false)
            setSaid(t('cloud.published.said.moved'))
          }}
        />
      )}
    </section>
  )
}

/** What was found in the creation, or why nobody looked into it yet. */
function Findings({ creation: { state }, locale, onLook }: { creation: CreationLook; locale: string; onLook(): void }) {
  const { t } = useTranslation()
  if (state.status === 'none') return null
  const BOX = 'flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-foreground/[0.03] px-4 py-3 wrap-anywhere'
  if (state.status === 'problem') return <p role="alert" className={BOX} data-publish-look="problem">{t(state.problem.key, state.problem.values)}</p>
  if (state.status !== 'ready') {
    return <p role="status" className={BOX} data-publish-look={state.status}>{t(state.status === 'asleep' ? 'cloud.published.look.asleep' : state.status === 'starting' ? 'cloud.published.look.starting' : 'cloud.published.look.looking')}</p>
  }
  const { keys, personal, isOut, version } = state.look
  return (
    <div role="status" className={BOX} data-publish-look="ready">
      {isOut && <p>{t('cloud.published.look.isOut', { version })}</p>}
      {keys.length === 0
        ? <p className="flex gap-1.5"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" /><span>{t('cloud.published.found.noKeys')}</span></p>
        : (
            <div className="flex gap-1.5" data-publish-keys={keys.length}>
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div className="min-w-0">
                <p className="font-medium">{t('cloud.published.found.keys', { count: keys.length })}</p>
                <ul className="list-disc ps-4">{keys.slice(0, 5).map(({ label, line }, i) => <li key={i}>{label}, {linesWords(line === null ? [] : [line], locale, t)}</li>)}</ul>
              </div>
            </div>
          )}
      {personal.length > 0 && (
        <p className="flex gap-1.5" data-publish-personal="">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
          <span className="min-w-0">{t('cloud.published.found.personal', { found: personalWords(personal, locale, t) })}{' '}<button type="button" className={`${LINK} max-sm:min-h-11`} onClick={onLook} data-publish-look-at="">{t('cloud.published.found.look')}</button></span>
        </p>
      )}
    </div>
  )
}

function PersonalDialog({ look, locale, isPublishing, onClose, onSeen }: { look: PublicationLook; locale: string; isPublishing: boolean; onClose(): void; onSeen(): Promise<void> }) {
  const { t } = useTranslation()
  return (
    <ConfirmDialog
      name="personal-data" title={t('cloud.published.personal.title')} description={<p>{t('cloud.published.personal.text')}</p>}
      confirmLabel={isPublishing ? t('cloud.published.personal.publish', { version: look.version }) : t('cloud.published.personal.seen')} busyLabel={t('cloud.published.publish.busy')} onClose={onClose} onConfirm={onSeen}
    >
      <ul className="flex flex-col gap-1 text-label-sm" data-personal-list="">
        {look.personal.map((one) => <li key={one.kind} className="wrap-anywhere"><span className="font-medium">{personalWords([one], locale, t)}</span>, {linesWords(one.lines, locale, t)}{one.count > one.lines.length && one.lines.length > 0 ? ' …' : ''}</li>)}
      </ul>
    </ConfirmDialog>
  )
}
