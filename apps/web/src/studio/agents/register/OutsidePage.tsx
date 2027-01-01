/**
 * An agent of another platform (LIB-1): the form for a new one at `/o/:orgSlug/studio/agents/outside/new`, and the page of one with what it is for,
 * which data it sees, what its card says, and whether its address still answers with a card. Studio does not run it and sees none of its work.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_REGISTRY_LIMITS as L, type Member, type StudioAgentCard, type StudioOutsideAgent, type StudioOutsidePage } from '@nexgile/platform-client'
import { formatDateTime, formatDay, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton, DangerButton, TextField } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { detailString, reasonOf } from '../../../shell/errors'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell } from '../../../shell/router'
import { useShellTitle } from '../../../shell/titles'
import { LINK, Problem } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, STUDIO_PAGE } from '../../layout'
import { usePress } from '../../meanwhile'
import { useOnce } from '../../once'
import { studioAgentsPath, studioOutsideAgentPath } from '../../paths'
import { FIELD, LABEL, useStep } from '../../release/parts'
import { studioProblem, untilGone } from '../../studio-errors'
import { keepUnsent } from '../../unsent'
import { useWhileOn } from '../../while-on'
import { AgentNotes } from './AgentNotes'
import { REFRESH_MS } from './AgentPage'
import { OwnerFields, ownerInput, Refused, rolesOf, tagsOf, useOrgPeople, type OwnerDraft, type OwnerKind } from './dialogs'
import { EMPTY_NEW, fieldsOf, inputOf, isSame, keptOf, placeOf, type Fields, type NewFields } from './outside-fields'
import { nameOfField, OutsideForm } from './OutsideForm'
import { Header, Noted, Said, Section } from './parts'
import { conflictOf, registryProblem } from './registry-words'
import { DoesMark, OtherPlatform, StateMark } from './Rows'
import { useEntryTitle } from '../../project/title'

/** What was refused. A password or a key in a field: which field it is. */
function FormRefused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  const field = reasonOf(error) === 'secret' ? nameOfField(detailString(error, 'field')) : null
  return field ? <Notice><p data-registry-refused="">{t('studio.registry.refused.secretIn', { field: t(field) })}</p></Notice> : <Refused error={error} />
}

const ownerDraft = ({ ownerKind, ownerId, ownerName, role }: NewFields): OwnerDraft => ({ kind: ownerKind as OwnerKind, person: ownerId ? { userId: ownerId, displayName: ownerName, email: null } satisfies Pick<Member, 'userId' | 'displayName' | 'email'> : null, role })

export function NewOutsidePage({ client = platform }: { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const heading = usePageHeadingFocus()
  useShellTitle('studio.registry.newOutside')
  const [fields, setFields] = useState<NewFields>(() => ({ ...EMPTY_NEW, ...keptOf(null) }))
  const [ownerMissing, setOwnerMissing] = useState(false)
  const [tagWrong, setTagWrong] = useState<string | null>(null)
  const people = useOrgPeople(client, orgId)
  const choices = useRead(useCallback((signal: AbortSignal) => client.call('studio.registry.list', { params: { orgId }, query: {} }, { signal }), [client, orgId]))
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, registryProblem)
  const off = useWhileOn(error, orgId)
  if (off) return off
  const change = (next: NewFields) => {
    setFields(next)
    setOwnerMissing(false)
    setTagWrong(null)
    keepUnsent(placeOf(null), isSame(next, EMPTY_NEW) ? null : next)
  }
  const draft = ownerDraft(fields)
  const send = () => {
    // Nobody has to be named: a person or a role that was left empty is asked for only when something was typed there
    const owner = draft.kind === 'person' && !draft.person ? null : ownerInput(draft)
    const tags = tagsOf(fields.tags)
    setOwnerMissing(owner === undefined)
    const wrong = tags.some((tag) => tag.length > L.tag) ? t('studio.registry.note.tagLong', { max: L.tag }) : tags.length > L.tags ? t('studio.registry.refused.tags', { max: L.tags }) : null
    setTagWrong(wrong)
    if (owner === undefined || wrong) return
    void run('add', async ({ isThere }) => {
      const body = { ...inputOf(fields), owner, folder: fields.folder || null, tags }
      const made = await once(body, (idempotencyKey) => client.call('studio.registry.addOutside', { params: { orgId }, body }, { idempotencyKey }))
      keepUnsent(placeOf(null), null)
      if (isThere() && made.item.kind === 'outside') navigateShell(studioOutsideAgentPath(slug, made.item.outside.id), { replace: true })
    })
  }
  const folders = choices.value?.choices.folders ?? []
  return (
    <div className={STUDIO_PAGE} data-studio-outside="new" data-ready="">
      <Header heading={heading} title={t('studio.registry.newOutside')} orgSlug={slug} />
      {!memberAllows(org, 'studio.package.edit') ? <Notice tone="info">{t('studio.errors.notAllowed')}</Notice> : (
        <section aria-label={t('studio.registry.newOutside')} className={`${CARD} max-w-4xl`}>
          <p className="text-label-sm text-secondary">{t('studio.registry.outside.about')}</p>
          <OutsideForm
            client={client} orgId={orgId} value={fields} busy={busy !== null} onChange={change} onSend={send}
            more={
              <div className="flex min-w-0 flex-col gap-4 border-t border-border pt-4">
                <OwnerFields people={people} value={draft} roles={choices.value ? rolesOf(choices.value.choices) : []} isMissing={ownerMissing} disabled={busy !== null} onChange={({ kind, person, role }) => change({ ...fields, ownerKind: kind, ownerId: person?.userId ?? '', ownerName: person?.displayName ?? person?.email ?? '', role })} />
                <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <label htmlFor="outside-folder" className={LABEL}>{t('studio.registry.folder')}</label>
                    <select id="outside-folder" value={folders.some(({ id }) => id === fields.folder) ? fields.folder : ''} disabled={busy !== null} onChange={(event) => change({ ...fields, folder: event.target.value })} className={`${FIELD} h-9 w-full`} data-outside-folder="">
                      <option value="">{t('studio.registry.folders.none')}</option>
                      {folders.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                    </select>
                    {choices.error !== null && <Problem error={choices.error} reading={choices.reading} onRetry={choices.again} />}
                  </div>
                  <TextField id="outside-tags" label={t('studio.registry.tags')} hint={t('studio.registry.note.tagsHint')} value={fields.tags} maxLength={L.tags * (L.tag + 2)} dir="auto" autoComplete="off" disabled={busy !== null} error={tagWrong} onChange={(event) => change({ ...fields, tags: event.target.value })} data-outside-tags="" />
                </div>
              </div>
            }
          >
            <FormRefused error={error} />
            <div className="flex flex-wrap items-center gap-3"><PrimaryButton type="submit" disabled={busy !== null} data-outside-save="">{t(busy ? 'studio.registry.note.busy' : 'studio.registry.outside.add')}</PrimaryButton></div>
          </OutsideForm>
        </section>
      )}
    </div>
  )
}

/** Changes what is written about it. When somebody else was faster, what the person wrote stays, and they see what is there now. */
function Change({ client, orgId, now, onWritten, onNewer, onClose }: { client: StudioClient; orgId: string; now: { outside: StudioOutsideAgent; revision: number }; onWritten(next: StudioOutsidePage): void; onNewer(next: StudioOutsidePage): void; onClose(): void }) {
  const { t } = useTranslation()
  const { outside, revision } = now
  const newest = fieldsOf(outside)
  const [kept] = useState(() => keptOf(outside.id))
  const [fields, setFields] = useState<Fields>(() => ({ ...newest, ...(kept && Object.fromEntries(Object.entries(kept).filter(([field]) => field in newest))) }))
  /** What the person saw. A change is refused when there is a newer one, and once they were told, it goes on from that. */
  const [base, setBase] = useState(Number(kept?.revision ?? revision))
  const [newer, setNewer] = useState<Fields | null>(null)
  const { busy, error, run } = useStep(undefined, registryProblem)
  const place = placeOf(outside.id)
  const change = (next: Fields) => {
    setFields(next)
    keepUnsent(place, isSame(next, newest) ? null : { ...next, revision: String(base) })
  }
  const send = () => void run('change', async ({ isThere }) => {
    const params = { orgId, outsideId: outside.id }
    try {
      const next = await client.call('studio.registry.changeOutside', { params, body: { ...inputOf(fields), revision: base } })
      keepUnsent(place, null)
      onWritten(next)
      if (isThere()) onClose()
    } catch (caught) {
      if (conflictOf(caught)?.reason !== 'changed') throw caught
      const next = await client.call('studio.registry.outside', { params })
      onNewer(next)
      setBase(next.item.revision)
      setNewer(fieldsOf(next.item.outside))
      throw caught
    }
  })
  const others = newer ? (Object.keys(newer) as (keyof Fields)[]).filter((field) => newer[field].trim() !== (fields[field] ?? '').trim()) : []
  return (
    <section aria-label={t('studio.registry.outside.change')} className={`${CARD} max-w-4xl`} data-outside-change="">
      <OutsideForm client={client} orgId={orgId} value={fields} busy={busy !== null} onChange={change} onSend={send}>
        <FormRefused error={error} />
        {others.length > 0 && (
          <Notice tone="info">
            <p>{t('studio.registry.outside.newer')}</p>
            <dl className="mt-1 flex min-w-0 flex-col" data-outside-newer={others.length}>{others.map((field) => <Said key={field} label={t(nameOfField(field)!)}>{newer![field] || '–'}</Said>)}</dl>
          </Notice>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryButton type="submit" disabled={busy !== null} data-outside-save="">{t(busy ? 'studio.registry.note.busy' : 'studio.registry.note.save')}</PrimaryButton>
          <SecondaryButton onClick={() => { keepUnsent(place, null); onClose() }} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton>
        </div>
      </OutsideForm>
    </section>
  )
}

const isWeb = (address: string): boolean => /^https?:\/\//i.test(address) && URL.canParse(address)

function About({ outside, now }: { outside: StudioOutsideAgent; now: number }) {
  const { t } = useTranslation()
  const { purpose, does, sees, platform: of, address, contractUntil, cardAddress } = outside
  const hasEnded = contractUntil !== null && contractUntil < new Date(now).toISOString().slice(0, 10)
  return (
    <Section title={t('studio.registry.outside.what')} name="outside">
      <p dir="auto" className="max-w-4xl text-label whitespace-pre-line wrap-anywhere">{written(purpose)}</p>
      <dl className="flex min-w-0 flex-col divide-y divide-border">
        <Said label={t('studio.registry.column.does')}><DoesMark does={does} /></Said>
        <Said label={t('studio.registry.outside.sees')} name="sees"><span className="whitespace-pre-line">{written(sees)}</span></Said>
        <Said label={t('studio.registry.outside.platform')} name="platform">{written(of)}</Said>
        <Said label={t('studio.registry.outside.address')} name="address">{address === '' ? '–' : isWeb(address) ? <a href={address} target="_blank" rel="noopener noreferrer" className={LINK}>{written(address)}</a> : written(address)}</Said>
        <Said label={t('studio.registry.outside.contractUntil')} name="contract">{contractUntil === null ? '–' : hasEnded ? <span className="font-medium text-destructive">{t('studio.registry.outside.ended', { day: formatDay(contractUntil) })}</span> : formatDay(contractUntil)}</Said>
        <Said label={t('studio.registry.outside.cardAddress')} name="card">{cardAddress === null ? t('studio.registry.outside.noCardAddress') : written(cardAddress)}</Said>
      </dl>
      <p className="text-label-sm text-secondary">{t('studio.registry.outside.notSeen')}</p>
    </Section>
  )
}

function CardSays({ card: { name, description, provider, version, protocol, skills } }: { card: StudioAgentCard }) {
  const { t } = useTranslation()
  return (
    <Section title={t('studio.registry.outside.cardSays')} name="card">
      <p dir="auto" className="text-label-sm wrap-anywhere"><span className="font-medium">{written(name)}</span>{description && <> {written(description)}</>}</p>
      <dl className="flex min-w-0 flex-col divide-y divide-border">
        {provider && <Said label={t('studio.registry.outside.cardProvider')}>{written(provider)}</Said>}
        {version && <Said label={t('studio.registry.outside.cardVersion')}>{protocol ? t('studio.registry.outside.cardVersions', { version, protocol }) : version}</Said>}
      </dl>
      {skills.length > 0 && (
        <>
          <h3 className="text-label-sm font-medium">{t('studio.registry.outside.cardSkills', { count: skills.length, number: formatNumber(skills.length) })}</h3>
          <ul role="list" className="flex max-h-96 min-w-0 flex-col gap-2 overflow-y-auto" data-card-skills={skills.length}>
            {skills.map((skill, index) => <li key={index} dir="auto" className="min-w-0 text-label-sm wrap-anywhere"><span className="font-medium">{written(skill.name)}</span>{skill.description && <span className="block text-secondary">{written(skill.description)}</span>}</li>)}
          </ul>
        </>
      )}
    </Section>
  )
}

function OpenOutside({ client, outsideId }: { client: StudioClient; outsideId: string }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const heading = usePageHeadingFocus()
  const press = usePress()
  const params = { orgId, outsideId }
  const answer = useRead(useCallback(async (signal: AbortSignal) => ({ page: await client.call('studio.registry.outside', { params: { orgId, outsideId } }, { signal }), at: serverNow() }), [client, orgId, outsideId]))
  const { reading, again } = answer
  const { value, error } = useKeptAnswer(answer)
  useEntryTitle(value?.page.item.outside?.name, t('studio.registry.page.title'))
  /** What a change answered: newer than what was read, until it is read again. */
  const [after, setAfter] = useState<{ page: StudioOutsidePage; of: unknown } | null>(null)
  const [isChanging, setChanging] = useState(() => keptOf(outsideId) !== null)
  const [isDeleting, setDeleting] = useState(false)
  usePeriodicRefresh(() => { if (!reading) again() }, REFRESH_MS)
  const off = useWhileOn(error, orgId)
  if (off) return off
  const page = after && after.of === value ? after.page : value?.page
  const mayEdit = memberAllows(org, 'studio.package.edit')
  const now = value?.at ?? 0
  const outside = page?.item.outside
  const name = outside ? written(outside.name) : t('studio.registry.page.title')
  return (
    <div className={STUDIO_PAGE} data-studio-outside={outsideId} data-ready={page ? '' : undefined}>
      <Header heading={heading} title={name} orgSlug={slug} marks={page && <><OtherPlatform /><StateMark item={page.item} now={now} />{page.item.sign && <span className="text-secondary">{t('studio.registry.outside.askedAt', { time: formatDateTime(page.item.sign.askedAt) })}</span>}</>}>
        {page && mayEdit && !isChanging && <><SecondaryButton onClick={() => setChanging(true)} data-outside-edit="">{t('studio.registry.note.change')}</SecondaryButton><DangerButton onClick={() => setDeleting(true)} data-outside-delete="">{t('studio.registry.outside.delete')}</DangerButton></>}
      </Header>
      {error !== null && <Problem isPage={!page} error={error} reading={reading} onRetry={again} />}
      {!page && error === null && <LoadingRows label={t('studio.registry.page.loading')} />}
      {page && outside && (isChanging && mayEdit ? (
        <Change
          client={client} orgId={orgId} now={{ outside, revision: page.item.revision }} onNewer={(next) => setAfter({ page: next, of: value })} onClose={() => setChanging(false)}
          onWritten={(next) => { setAfter({ page: next, of: value }); again() }}
        />
      ) : (
        <div className="grid min-w-0 items-start gap-4 sm:gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
            <About outside={outside} now={now} />
            <AgentNotes client={client} orgId={orgId} item={page.item} title={t('studio.registry.notes.title')} onChanged={again} />
            {page.card && <CardSays card={page.card} />}
          </div>
          <Noted client={client} orgId={orgId} item={page.item} mayEdit={mayEdit} by={page.changedBy} at={page.changedAt} onChanged={again} />
        </div>
      ))}
      {isDeleting && outside && (
        <ConfirmDialog
          name="registry-outside-delete" title={t('studio.registry.outside.deleteTitle', { name })} description={t('studio.registry.outside.deleteAbout')} confirmLabel={t('studio.registry.outside.delete')} busyLabel={t('studio.registry.note.busy')} danger describe={studioProblem} onClose={() => setDeleting(false)}
          onConfirm={() => {
            const now = press()
            return now.watch((async () => {
              await untilGone(client.call('studio.registry.deleteOutside', { params }))
              keepUnsent(placeOf(outsideId), null)
              setDeleting(false)
              now.go(studioAgentsPath(slug), { replace: true })
            })())
          }}
        />
      )}
    </div>
  )
}

export function OutsidePage({ outsideId, client = platform }: { outsideId: string; client?: StudioClient }) {
  return <OpenOutside key={`${useCurrentOrg().orgId} ${outsideId}`} client={client} outsideId={outsideId} />
}
