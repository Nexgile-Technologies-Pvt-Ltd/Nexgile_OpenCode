/**
 * `/o/:orgSlug/studio/access/groups/:groupId` (ORG-1): the people of a group. A group of the organisation is changed here, one of the company's
 * directory only there.
 */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_ACCESS_LIMITS as L, type StudioAccessWho, type StudioGroup, type StudioGroupDetail, type StudioGroupPerson } from '@nexgile/platform-client'
import { formatDate, formatList, formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { MoreButton, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../layout'
import { usePress } from '../meanwhile'
import { studioAccessPath } from '../paths'
import { useStep } from '../release/parts'
import { studioProblem, untilGone } from '../studio-errors'
import { useOpened } from '../opened'
import { ACCESS_FLAG, accessProblem, nameOfWho, ROLE } from './access-words'
import { Find, forgetGroupWords, GroupDialog, useParts } from './AccessPage'
import { afterSent, Avatar, because, NextWhy, Refused } from './parts'
import { WhoPicker } from './WhoPicker'
import { useWordsInAddress } from '../find-in-address'
import { useEntryTitle } from '../project/title'

const REFRESH_MS = 15_000
const peopleOf = ({ people }: StudioGroupDetail): StudioGroupPerson[] => people

const USES = ['projects', 'units', 'roles', 'budgets', 'ruleSets', 'chats'] as const

/** What the people of a group lose when it is deleted. It is given for the whole organisation, so it is not only about Studio. */
function GoesWith({ group }: { group: StudioGroup }) {
  const { t } = useTranslation()
  const uses = USES.filter((use) => group[use] > 0).map((use) => t(`studio.access.group.uses.${use}`, { count: group[use], number: formatNumber(group[use]) }))
  return (
    <>
      <p>{t('studio.access.group.deletePeople', { count: group.people, number: formatNumber(group.people) })}</p>
      <p data-group-goes={uses.length}>{uses.length === 0 ? t('studio.access.group.deleteUnused') : t('studio.access.group.deleteUses', { uses: formatList(uses) })}</p>
    </>
  )
}

/** `onSend` gets what to send. It says whether there was anything. */
function ChangeGroup({ group, client, params, busy, error, onSend, onClose }: {
  group: StudioGroup; client: StudioClient; params: { orgId: string; groupId: string }; busy: boolean; error: unknown; onSend(send: () => Promise<boolean>): void; onClose(): void
}) {
  // the page reads the group again after a refusal, so what the person saw is kept here
  const { opened, heard } = useOpened({ name: group.name, description: group.description })
  const change = async (about: { name: string; description: string }): Promise<boolean> => {
    // only what the person changed: somebody else may have written the other one meanwhile
    const body = { ...(about.name !== opened.name && { name: about.name }), ...(about.description !== opened.description && { description: about.description }) }
    if (Object.keys(body).length === 0) return false
    try {
      await client.call('studio.groups.update', { params, body: { ...body, was: opened } })
      return true
    } catch (caught) {
      heard(caught)
      throw caught
    }
  }
  return <GroupDialog group={opened} of={params.groupId} busy={busy} error={error} onClose={onClose} onSend={(about) => onSend(() => change(about))} />
}

function OpenGroup({ groupId, client }: { groupId: string; client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const heading = usePageHeadingFocus()
  const params = { orgId: org.orgId, groupId }
  const [q, setQ] = useWordsInAddress('person')
  const ask = useCallback((query: { q: string; offset: number }) => client.call('studio.groups.get', { params: { orgId: org.orgId, groupId }, query }), [client, org.orgId, groupId])
  const { value, error, reading, again, more } = useParts('people', ask, peopleOf, q)
  useEntryTitle(value?.first.group.name, t('studio.access.groups.title'))
  const [dialog, setDialog] = useState<'change' | 'delete' | null>(null)
  usePeriodicRefresh(() => { if (dialog === null) void again() }, REFRESH_MS)
  const { busy, error: refused, run } = useStep(() => void again(), accessProblem)
  const press = usePress(accessProblem)
  const [said, setSaid] = useState('')
  const [why, setWhy] = useState('')
  const [chosen, setChosen] = useState<StudioAccessWho | null>(null)
  const [isMissing, setIsMissing] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLHeadingElement>(null)
  const find = useCallback(async (words: string, signal: AbortSignal) => {
    const { found, more: hasMore } = await client.call('studio.groups.find', { params: { orgId: org.orgId, groupId }, query: { q: words } }, { signal })
    return { found: found.map(({ who, isIn }) => ({ who, there: isIn ? t('studio.access.group.isIn') : null })), more: hasMore }
  }, [client, org.orgId, groupId, t])

  if (error !== null && studioProblem(error).switchedOff) return <FeatureDisabledPage flag={ACCESS_FLAG} />
  const group = value?.first.group ?? null
  const mayManage = !org.personal && memberAllows(org, 'studio.people.manage')
  const mayChange = group !== null && !group.fromDirectory && mayManage
  const total = value?.first.total ?? 0
  const isGone = error !== null && studioProblem(error).key === 'studio.errors.gone'
  return (
    <div className={STUDIO_PAGE} data-studio-group={groupId} data-ready={group && !isGone ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioAccessPath(org.slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.access.org.title')}</ShellLink>
        <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} dir="auto" className={`${PAGE_TITLE} wrap-anywhere`}>{group && !isGone ? written(group.name) : t('studio.access.groups.title')}</h1>
            {group && !isGone && <p className={PAGE_DESCRIPTION} dir="auto">{group.fromDirectory ? t('studio.access.group.directory') : written(group.description)}</p>}
          </div>
          {mayChange && !isGone && (
            <div className="flex flex-wrap items-center gap-2">
              <SecondaryButton onClick={() => setDialog('change')} data-group-change="">{t('studio.access.groups.change')}</SecondaryButton>
              <DangerButton onClick={() => setDialog('delete')} data-group-delete="">{t('studio.access.group.delete')}</DangerButton>
            </div>
          )}
        </div>
      </header>
      {!mayManage && <Notice tone="info">{t(org.personal ? 'studio.access.personal' : 'studio.errors.notAllowed')}</Notice>}
      {mayManage && error !== null && <Problem error={error} reading={reading} onRetry={() => void again()} />}
      {mayManage && !value && error === null && <LoadingRows label={t('studio.access.loading')} />}
      {mayManage && group && !isGone && value && (
        <section aria-labelledby={`${id}-people`} className={`${CARD} max-w-5xl`} data-group-people={total}>
          <h2 id={`${id}-people`} ref={list} tabIndex={-1} className={SECTION_TITLE}>{t('studio.access.group.people')}</h2>
          <p className="text-label-sm text-secondary">{t('studio.access.groups.people', { count: group.people, number: formatNumber(group.people) })} · {t('studio.access.groups.projects', { count: group.projects, number: formatNumber(group.projects) })}</p>
          {mayChange && (
            <form
              noValidate className="flex min-w-0 flex-wrap items-start gap-2" data-group-add=""
              onSubmit={(event) => {
                event.preventDefault()
                if (busy !== null) return
                if (!chosen) {
                  setIsMissing(true)
                  field.current?.focus()
                  return
                }
                void run('add', async () => {
                  await client.call('studio.groups.add', { params: { ...params, userId: chosen.id }, body: because(why) })
                  setWhy(afterSent(why))
                  setSaid(t('studio.access.group.added', { name: nameOfWho(chosen) }))
                  setChosen(null)
                  field.current?.focus()
                  await again()
                })
              }}
            >
              <WhoPicker label={t('studio.access.group.person')} chosen={chosen} field={field} find={find} disabled={busy !== null} problem={isMissing ? t('studio.access.group.missing') : null} onChoose={(who) => { setChosen(who); setIsMissing(false) }} />
              <PrimaryButton type="submit" aria-disabled={busy !== null || undefined} className="h-10" data-group-send="">{t('studio.access.add.button')}</PrimaryButton>
            </form>
          )}
          {mayChange && <NextWhy value={why} onChange={setWhy} />}
          {dialog === null && <Refused error={refused} />}
          <SaidHere isResult>{said && refused === null && <p className="text-label-sm" data-group-said="">{said}</p>}</SaidHere>
          {(group.people > L.page || q !== '') && <Find name="person" label={t('studio.access.findHere')} asked={q} onSearch={setQ} />}
          {total === 0 && <p className="py-2 text-label" data-group-nobody="">{t(q === '' ? 'studio.access.group.nobody' : 'studio.access.foundNone')}</p>}
          {total > 0 && (
            <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
              {value.items.map((person) => {
                const name = person.name || person.email
                return (
                  <li key={person.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:px-4" data-group-person={person.id}>
                    <Avatar name={name} />
                    <p className="min-w-0 flex-1 basis-48 text-label wrap-anywhere">
                      <bdi className="font-semibold">{name}</bdi> {person.name && <bdi className="text-label-sm text-secondary">{person.email}</bdi>}
                      <span className="block text-label-sm text-secondary">
                        {[t(ROLE[person.role]), ...(person.at === null ? [] : [person.by?.name ? t('studio.access.since.added', { date: formatDate(person.at), name: person.by.name }) : formatDate(person.at)])].join(' · ')}
                      </span>
                    </p>
                    {mayChange && (
                      <SecondaryButton
                        aria-disabled={busy !== null || undefined} aria-label={t('studio.access.group.takeOf', { name })} className="h-8 text-label-sm" data-group-take=""
                        onClick={() => void run('take', async ({ focus }) => {
                          await untilGone(client.call('studio.groups.remove', { params: { ...params, userId: person.id }, body: because(why) }))
                          setWhy(afterSent(why))
                          setSaid(t('studio.access.group.taken', { name }))
                          await again()
                          focus(list.current)
                        })}
                      >{t('studio.access.group.take')}</SecondaryButton>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {value.items.length < total && <MoreButton reading={reading} onMore={more} className="self-center">{t('studio.access.more', { number: formatNumber(total - value.items.length) })}</MoreButton>}
        </section>
      )}
      {dialog === 'change' && group && (
        <ChangeGroup
          group={group} client={client} params={params} busy={busy !== null} error={refused} onClose={() => setDialog(null)}
          onSend={(send) => void run('change', async () => {
            if (await send()) await again()
            forgetGroupWords(groupId)
            setDialog(null)
          })}
        />
      )}
      {dialog === 'delete' && group && (
        <ConfirmDialog
          name="studio-delete-group" danger title={t('studio.access.group.deleteTitle', { name: written(group.name) })} confirmLabel={t('studio.access.group.delete')} busyLabel={t('studio.project.delete.busy')}
          description={<GoesWith group={group} />} describe={(caught) => accessProblem(t, caught)} onClose={() => setDialog(null)}
          onConfirm={() => {
            const now = press()
            return now.watch((async () => {
              await untilGone(client.call('studio.groups.delete', { params, body: because(why) }))
              setDialog(null)
              now.go(studioAccessPath(org.slug))
            })())
          }}
        />
      )}
    </div>
  )
}

export default function GroupPage({ groupId, client = platform }: { groupId: string; client?: StudioClient }) {
  return <OpenGroup key={`${useCurrentOrg().orgId} ${groupId}`} groupId={groupId} client={client} />
}
