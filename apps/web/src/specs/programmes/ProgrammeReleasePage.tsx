/**
 * A release of a programme, `…/programme/releases/:releaseId` (SGN-4.2): where each project stands, in one line for each.
 *
 * - Every number is a link to the list it was counted from, for a reader who may open the project. Of a project they
 *   have no role on they read what its people publish, and otherwise its name and whether it is ready.
 * - The last line adds up the projects that have numbers here, and says how many those are.
 * - The programme's Owners and Admins change its name and day, leave a project out, delete a planned release and freeze
 *   it: the release of every project in one go, or none, with the names of the projects that are not ready.
 * - A frozen release shows the numbers of the moment it was frozen, also of projects that left the programme since.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, ArrowLeft, Check, CircleDashed, Download, Lock, MinusCircle, Snowflake } from 'lucide-react'
import type { ProgrammeNumbers, ProgrammeReleaseProject, ProgrammeReleaseView, WorkItemStatus } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { KeyBadge, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useOneAction } from '../hooks/useOneAction'
import { STATUS_KEYS } from '../items/model'
import { openPointsPath, programmeReleasesPath, projectPath, projectRequestPath, projectSettingsPath } from '../paths'
import { PROJECT_NAME_MAX } from '../project-form'
import type { ReleasesClient } from '../releases/parts'
import { spreadsheetQuery } from '../spreadsheet'
import { useVersionTimes } from '../versions/parts'
import { NO_LINKS, numberLinks, partKeyOf, programmeProblem, statesWithItems, type NumberLinks } from './model'
import { ProgrammeFrame, type ProgrammePlace } from './ProgrammeFrame'
import { ReleaseDay } from './ProgrammeReleasesPage'
import { FreezeProgrammeDialog, ProgrammeReleaseForm } from './ReleaseDialogs'

const LINK = 'underline decoration-foreground/40 underline-offset-2 hover:text-accent hover:decoration-accent'
const COLUMN = 'px-3 py-2 text-left align-bottom font-medium text-foreground/70'
const CELL = 'px-3 py-2.5 align-top max-xl:block max-xl:px-0 max-xl:py-0.5'

/** How a project's part stands, by a word beside its sign. */
export function PartWord({ project: p }: { project: ProgrammeReleaseProject }) {
  const { t } = useTranslation()
  const Icon = p.leftOut ? MinusCircle : p.readiness === 'frozen' ? Lock : p.archived ? Archive : p.readiness === 'ready' ? Check : CircleDashed
  return (
    <span className={`inline-flex min-w-0 items-center gap-1.5 ${!p.leftOut && (p.readiness === 'ready' || p.readiness === 'frozen') ? 'font-medium' : ''}`} data-programme-part={p.leftOut ? 'left_out' : p.archived && p.readiness !== 'frozen' ? 'archived' : p.readiness}>
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0">{t(partKeyOf(p))}</span>
    </span>
  )
}

/** A number, as a link to the list it was counted from when there is one; `of` says out loud what it counts and where. */
function Counted({ href, of, children }: { href: string | null; of: string; children: ReactNode }) {
  const words = <>{children}<span className="sr-only"> {of}</span></>
  return href ? <ShellLink href={href} className={LINK} data-programme-number-link="">{words}</ShellLink> : <span>{words}</span>
}

/** Below the width of the table a row is a card, and each cell says what it is. */
function Cell({ label, children, ...attributes }: { label: string; children: ReactNode; [data: `data-${string}`]: string | number }) {
  return (
    <td className={CELL} {...attributes}>
      <span aria-hidden="true" className="text-foreground/70 xl:hidden">{label}: </span>
      {children}
    </td>
  )
}

/** What a frozen release counted, by name: `OP-4, OP-9`. */
function Listed({ items, label }: { items: ReadonlyArray<{ key: string; href: string }>; label: string }) {
  if (items.length === 0) return null
  return (
    <ul aria-label={label} className="flex min-w-0 flex-wrap gap-x-2">
      {items.map(i => <li key={i.key}><ShellLink href={i.href} className={`${LINK} inline-flex min-h-6 items-center font-mono`}>{i.key}</ShellLink></li>)}
    </ul>
  )
}

function NumberCells({ numbers: n, links, name, listed }: { numbers: ProgrammeNumbers; links: NumberLinks; name: string; listed?: { openPoints: ReactNode; lateRequests: ReactNode } }) {
  const { t } = useTranslation()
  const of = (what: string) => t('specs.programmes.release.ofProject', { what, name })
  const label = {
    phases: t('specs.programmes.release.column.phasesApproved'),
    points: t('specs.programmes.release.column.openPoints'),
    items: t('specs.programmes.release.column.items'),
    tests: t('specs.programmes.release.column.failedTests'),
    late: t('specs.programmes.release.column.lateRequests'),
  }
  const states = statesWithItems(n.items)
  const part = (some: number, total: number) => t('specs.programmes.release.part', { part: some, total })
  return (
    <>
      <Cell label={label.phases} data-programme-number="phases"><Counted href={links.phases} of={of(label.phases)}>{part(n.phases.approved, n.phases.total)}</Counted></Cell>
      <Cell label={label.points} data-programme-number="openPoints"><Counted href={links.openPoints} of={of(label.points)}>{n.openPoints}</Counted>{listed?.openPoints}</Cell>
      <Cell label={label.items} data-programme-number="items">
        {states.length === 0 ? (
          <Counted href={null} of={of(label.items)}>0</Counted>
        ) : (
          <ul aria-label={of(label.items)} className="inline-flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">
            {states.map((s: WorkItemStatus) => (
              <li key={s} className="whitespace-nowrap" data-programme-items={s}>
                {t(STATUS_KEYS[s])} <Counted href={links.items(s)} of={of(t(STATUS_KEYS[s]))}>{n.items[s]}</Counted>
              </li>
            ))}
          </ul>
        )}
      </Cell>
      <Cell label={label.tests} data-programme-number="tests"><Counted href={links.tests} of={of(label.tests)}>{part(n.tests.failed, n.tests.total)}</Counted></Cell>
      <Cell label={label.late} data-programme-number="lateRequests"><Counted href={links.lateRequests} of={of(label.late)}>{n.lateRequests}</Counted>{listed?.lateRequests}</Cell>
    </>
  )
}

interface TableProps {
  view: ProgrammeReleaseView
  orgSlug: string
  busy: boolean
  onLeaveOut(project: ProgrammeReleaseProject, leftOut: boolean): void
}

export function ProgrammeReleaseTable({ view, orgSlug, busy, onLeaveOut }: TableProps) {
  const { t } = useTranslation()
  const frozen = view.release.state === 'frozen'
  const mayLeaveOut = view.mayManage && !frozen
  const columns = ['project', 'state', 'release', 'phasesApproved', 'openPoints', 'items', 'failedTests', 'lateRequests'] as const
  const keys: Record<(typeof columns)[number], string> = {
    project: 'specs.programmes.release.column.project',
    state: 'specs.programmes.release.column.state',
    release: 'specs.programmes.release.column.release',
    phasesApproved: 'specs.programmes.release.column.phasesApproved',
    openPoints: 'specs.programmes.release.column.openPoints',
    items: 'specs.programmes.release.column.items',
    failedTests: 'specs.programmes.release.column.failedTests',
    lateRequests: 'specs.programmes.release.column.lateRequests',
  }
  return (
    <table className="w-full border-collapse text-left text-label-sm max-xl:block" data-programme-release-table={view.projects.length}>
      <caption className="sr-only">{t('specs.programmes.release.caption', { name: view.release.name })}</caption>
      <thead className="max-xl:sr-only">
        <tr className="border-b border-border">
          {columns.map(c => <th key={c} scope="col" className={COLUMN}>{t(keys[c])}</th>)}
          {mayLeaveOut && <th scope="col" className={COLUMN}><span className="sr-only">{t('specs.programmes.release.column.change')}</span></th>}
        </tr>
      </thead>
      <tbody className="max-xl:flex max-xl:flex-col max-xl:gap-3">
        {view.projects.map((p, index) => {
          const listed = p.key !== null && p.listed
          return (
            <tr key={p.id ?? `gone-${index}`} className="border-b border-border max-xl:block max-xl:rounded-lg max-xl:border max-xl:p-3" data-programme-release-project={p.id ?? ''}>
              <th scope="row" className={`${CELL} text-left font-normal`}>
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  {p.key ? (
                    <ShellLink href={projectPath(orgSlug, p.key)} className="min-w-0 font-semibold underline-offset-2 wrap-anywhere hover:text-accent hover:underline" data-programme-release-project-link=""><span {...nameProps(p.name, PROJECT_NAME_MAX)} /></ShellLink>
                  ) : (
                    <span className="min-w-0 font-semibold wrap-anywhere" {...nameProps(p.name, PROJECT_NAME_MAX)} />
                  )}
                  {p.key && <KeyBadge projectKey={p.key} />}
                </span>
              </th>
              <Cell label={t(keys.state)}>
                <PartWord project={p} />
                {p.mayName && p.key && !p.leftOut && (
                  <ShellLink href={projectSettingsPath(orgSlug, p.key, 'programmes')} className={`block ${LINK}`} aria-label={t('specs.programmes.release.nameItOf', { name: p.name })} data-programme-name-it="">{t('specs.programmes.release.nameIt')}</ShellLink>
                )}
              </Cell>
              <Cell label={t(keys.release)}>{p.release ? <span className="wrap-anywhere" {...nameProps(p.release.name, 100)} /> : <span className="text-foreground/70">{t(p.readiness === 'none' ? 'specs.programmes.release.none' : 'specs.programmes.release.notPublished')}</span>}</Cell>
              {p.numbers ? (
                <NumberCells
                  numbers={p.numbers}
                  links={numberLinks(orgSlug, p, frozen)}
                  name={p.name}
                  {...(listed
                    ? {
                        listed: {
                          openPoints: <Listed label={t('specs.programmes.release.ofProject', { what: t(keys.openPoints), name: p.name })} items={listed.openPoints.map(key => ({ key, href: `${openPointsPath(orgSlug, p.key!)}/${key}` }))} />,
                          lateRequests: <Listed label={t('specs.programmes.release.ofProject', { what: t(keys.lateRequests), name: p.name })} items={listed.lateRequests.map(r => ({ key: r.key, href: projectRequestPath(orgSlug, p.key!, r.id) }))} />,
                        },
                      }
                    : {})}
                />
              ) : (
                <td colSpan={5} className={`${CELL} text-foreground/70`} data-programme-no-numbers="">
                  {p.leftOut ? t('specs.programmes.release.notCounted') : p.archived ? t('specs.programmes.release.archivedNumbers') : t('specs.programmes.state.private')}
                </td>
              )}
              {mayLeaveOut && (
                <td className={CELL}>
                  {p.id !== null && (
                    <SecondaryButton
                      disabled={busy}
                      onClick={() => onLeaveOut(p, !p.leftOut)}
                      aria-label={t(p.leftOut ? 'specs.programmes.release.takeInOf' : 'specs.programmes.release.leaveOutOf', { name: p.name })}
                      data-programme-leave-out={p.leftOut ? 'in' : 'out'}
                    >
                      {t(p.leftOut ? 'specs.programmes.release.takeIn' : 'specs.programmes.release.leaveOut')}
                    </SecondaryButton>
                  )}
                </td>
              )}
            </tr>
          )
        })}
      </tbody>
      {view.counted > 0 && (
        <tfoot className="max-xl:mt-3 max-xl:block">
          <tr className="font-medium max-xl:block max-xl:rounded-lg max-xl:border max-xl:border-border max-xl:bg-sunken max-xl:p-3" data-programme-release-total={view.counted}>
            <th scope="row" colSpan={3} className={`${CELL} text-left font-semibold`}>{t('specs.programmes.release.together', { count: view.counted })}</th>
            <NumberCells numbers={view.totals} links={NO_LINKS} name={t('specs.programmes.release.together', { count: view.counted })} />
            {mayLeaveOut && <td className={CELL} />}
          </tr>
        </tfoot>
      )}
    </table>
  )
}

type Dialog = 'change' | 'freeze' | 'delete'

function Release({ org, project, releaseId, client, save }: ProgrammePlace & { releaseId: string; client: ReleasesClient; save(blob: Blob, fileName: string): void }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const params = { orgId: org.orgId, programmeId: project.id, releaseId }
  const read = useCallback(() => client.call('specs.programmeReleases.get', { params: { orgId: org.orgId, programmeId: project.id, releaseId } }), [client, org.orgId, project.id, releaseId])
  const { state, reload } = useQuietRead<ProgrammeReleaseView>(read, org.orgId, project.id)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [said, setSaid] = useState('')
  const { busy, problem, run } = useOneAction(programmeProblem)
  const title = useRef<HTMLHeadingElement>(null)
  // a button that went with what it did leaves the reader at the heading
  useEffect(() => {
    if (said && dialog === null && isFocusLost()) title.current?.focus()
  }, [said, dialog, state])
  const back = programmeReleasesPath(org.slug, project.key)

  if (state.status === 'loading') return <SkeletonRows rows={5} label={t('specs.programmes.release.loading')} />
  if (state.status === 'error') {
    const failed = programmeProblem(state.error)
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <SpecsProblemNotice problem={failed.gone ? { key: 'specs.programmes.release.gone' } : failed} {...(failed.gone ? {} : { onRetry: () => void reload(false) })} />
        <BackLink href={back} />
      </div>
    )
  }
  const view = state.value
  const { release } = view
  const manage = view.mayManage && release.state === 'planned'
  const silent = view.projects.filter(p => !p.numbers && !p.leftOut && !p.archived).length
  const close = () => {
    setDialog(null)
    void reload(true)
  }
  const done = async (words: string) => {
    await reload(true)
    setDialog(null)
    setSaid(words)
  }

  return (
    <section aria-labelledby="programme-release-heading" className="flex min-w-0 flex-col gap-4" data-programme-release-page={release.id} data-programme-release-frozen={release.state === 'frozen'}>
      <BackLink href={back} />
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
          <h2 ref={title} tabIndex={-1} id="programme-release-heading" className="text-xl font-semibold tracking-tight outline-none wrap-anywhere"><span {...nameProps(release.name, 100)} /></h2>
          <ReleaseDay release={release} />
          {release.note && <p className="max-w-3xl text-label-sm whitespace-pre-line wrap-anywhere">{release.note}</p>}
        </div>
        <div className="flex min-w-0 flex-wrap gap-2">
          {view.projects.length > 0 && (
            <SecondaryButton
              className="gap-1.5"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const res = await client.download('specs.programmeReleases.export', { params, query: spreadsheetQuery() })
                  save(await res.blob(), csvName(res.headers.get('content-disposition')))
                })
              }
              data-programme-release-csv=""
            >
              <Download aria-hidden="true" className="size-4 shrink-0" />
              {t('specs.programmes.release.csv')}
            </SecondaryButton>
          )}
          {manage && (
            <>
              <SecondaryButton onClick={() => setDialog('change')} disabled={busy} data-programme-release-change="">{t('specs.releases.list.change')}</SecondaryButton>
              <DangerButton onClick={() => setDialog('delete')} disabled={busy} data-programme-release-delete="">{t('specs.releases.delete.button')}</DangerButton>
              <PrimaryButton
                className="gap-1.5"
                disabled={busy}
                onClick={() => {
                  // what stops it is said from what is so now, not from when the page was opened
                  void reload(true)
                  setDialog('freeze')
                }}
                data-programme-release-freeze=""
              >
                <Snowflake aria-hidden="true" className="size-4 shrink-0" />
                {t('specs.releases.freeze.button')}
              </PrimaryButton>
            </>
          )}
        </div>
      </div>
      <p role="status" className={said ? 'text-label-sm' : 'sr-only'} data-programme-release-said="">{said}</p>
      <SpecsProblemNotice problem={problem} />
      {view.projects.length === 0 ? (
        <ProjectEmpty icon={Archive} data-programme-release-empty=""><p>{t('specs.programmes.release.empty')}</p></ProjectEmpty>
      ) : (
        <>
          <p className="max-w-3xl text-label-sm text-foreground/70" data-programme-release-at={view.at}>
            {t(release.state === 'frozen' ? 'specs.programmes.release.atFrozen' : 'specs.programmes.release.atNow', { time: dateTime(view.at) })}
            {release.state === 'planned' && ` ${t('specs.programmes.releases.ready', { ready: release.ready, count: release.projects })}`}
            {silent > 0 && ` ${t('specs.programmes.release.silent', { count: silent })}`}
          </p>
          <ProgrammeReleaseTable
            view={view}
            orgSlug={org.slug}
            busy={busy}
            onLeaveOut={(p, leftOut) =>
              void run(async () => {
                setSaid('')
                await client.call('specs.programmeReleases.leaveOut', { params: { ...params, projectId: p.id! }, body: { leftOut } })
                await reload(true)
                setSaid(t(leftOut ? 'specs.programmes.release.saidOut' : 'specs.programmes.release.saidIn', { name: p.name }))
              })
            }
          />
        </>
      )}
      {dialog === 'change' && <ProgrammeReleaseForm orgId={org.orgId} programmeId={project.id} client={client} release={release} onClose={close} onSaved={r => void done(t('specs.releases.said.changed', { name: r.name }))} />}
      {dialog === 'freeze' && <FreezeProgrammeDialog orgId={org.orgId} client={client} view={view} onClose={close} onFrozen={({ release: r }) => void done(t('specs.releases.said.frozen', { name: r.name }))} />}
      {dialog === 'delete' && (
        <ConfirmDialog
          name="delete-programme-release"
          danger
          title={t('specs.releases.delete.title', { name: release.name })}
          description={<p>{t('specs.programmes.releases.deleteIntro')}</p>}
          confirmLabel={t('specs.releases.delete.button')}
          busyLabel={t('specs.releases.delete.busy')}
          describe={programmeProblem}
          onClose={close}
          onConfirm={async () => {
            try {
              await client.call('specs.programmeReleases.delete', { params })
            } catch (error) {
              // somebody else deleted it meanwhile, which is what was wanted
              if (!programmeProblem(error).gone) throw error
            }
            navigateShell(back, { isGone: true })
          }}
        />
      )}
    </section>
  )
}

function BackLink({ href }: { href: string }) {
  const { t } = useTranslation()
  return (
    <ShellLink href={href} className="inline-flex w-fit items-center gap-1.5 text-label-sm font-medium text-muted-foreground hover:text-accent" data-programme-releases-back="">
      <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
      {t('specs.programmes.releases.all')}
    </ShellLink>
  )
}

/** The name in an answer's `Content-Disposition`; `release.csv` when it says none this app would write. */
export const csvName = (disposition: string | null): string => {
  const written = /filename\*=UTF-8''((?:[\w.-]|%[0-9A-F]{2}){1,800}\.csv)$/.exec(disposition ?? '')?.[1]
  if (!written) return 'release.csv'
  let name: string
  try {
    name = decodeURIComponent(written)
  } catch {
    return 'release.csv'
  }
  return /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_.-]{0,150}$/u.test(name) ? name : 'release.csv'
}

export default function ProgrammeReleasePage({ projectKey, releaseId, client = platform, save = saveBlobAs }: { projectKey: string; releaseId: string; client?: ReleasesClient; save?(blob: Blob, fileName: string): void }) {
  return <ProgrammeFrame projectKey={projectKey} client={client} current="releases" render={place => <Release {...place} releaseId={releaseId} client={client} save={save} />} />
}
