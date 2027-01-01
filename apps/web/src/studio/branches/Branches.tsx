/**
 * The branches of a project on its page about Git (BLD-8, docs/agents/branches.md): who changed what last, how far each is from the main one,
 * and what can be done with it. Everything else on the pages of a project is about the one branch that the address names.
 */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Ellipsis, GitMerge, Lock, PencilLine, Plus, ShieldCheck, Trash2, Undo2 } from 'lucide-react'
import { DropdownMenuItem } from '@radix-ui/react-dropdown-menu'
import type { StudioBranch, StudioBranches } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { useDrawnEachMinute } from '../../shell/use-now'
import { formatDateTime, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { holdsWords } from '../../shell/find-words'
import { ShellLink } from '../../shell/ShellLink'
import { focusMenuButton, menuRow, SpecMenu } from '../../specs/components/SpecMenu'
import { comparisonPath } from '../changes/comparison'
import { LINK, SaidHere } from '../changes/parts'
import { useFindInAddress } from '../find-in-address'
import { useFirstNew } from '../first-new'
import type { StudioClient } from '../home-store'
import { CARD, SUMMARY } from '../layout'
import { usePress, type ProblemOf } from '../meanwhile'
import { useOnce } from '../once'
import { studioProjectPath } from '../paths'
import { bringPath } from '../promotions/words'
import type { BranchAction } from './dialogs'
import { InGitOnly } from './InGitOnly'
import { againstWords, branchProblem, goneWords, IN_GIT, lastChangeWords } from './words'

const BADGE = 'inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-label-sm font-medium'
const HEAD = 'px-2 pb-2 text-start text-label-sm font-medium text-secondary first:ps-0 last:pe-0'
const GO = 'inline-flex min-h-8 max-w-full items-center rounded-md border border-border bg-background px-2.5 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent'
const CELL = 'px-2 py-2.5 align-top text-label-sm wrap-anywhere @max-lg:py-0 @max-lg:ps-0'
/** So many lines are drawn at once, and from so many branches on there is a field that finds one. */
const LINES = 50
const MANY = 8

export interface BranchesProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  list: StudioBranches
  onAction(action: BranchAction): void
  /** Something was done, and the list is another one. */
  onDone(said: string): void
}

function Row({ branch, isHere, main, orgSlug, may, hasMany, into, onAction }: { branch: StudioBranch; isHere: boolean; main: StudioBranch; /** The branch into which this one is brought: the next step of the way, or the main one. */ into: StudioBranch | undefined; may: StudioBranches['may']; hasMany: boolean } & Pick<BranchesProps, 'orgSlug' | 'onAction'>) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { id, name, isMain, lastChange, git } = branch
  const inGit = git && IN_GIT[git.state]
  const against = againstWords(t, branch)
  const entry = (action: 'rename' | 'rules' | 'delete', Icon: typeof Lock, label: string, colour = '') => (
    <DropdownMenuItem className={`${menuRow} ${colour}`} data-branch-action={action} onSelect={(event) => { focusMenuButton(event); onAction({ do: action, id }) }}><Icon aria-hidden="true" className="size-4 shrink-0" />{label}</DropdownMenuItem>
  )
  // a protected branch is renamed and deleted by those who may change it
  const mayChange = may.change && branch.mayChange
  return (
    <tr role="row" className="border-t border-border first:border-t-0 @max-lg:grid @max-lg:grid-cols-[minmax(45%,1fr)_minmax(0,auto)] @max-lg:gap-x-3 @max-lg:gap-y-1 @max-lg:py-3" data-branch={name} data-branch-id={id} data-here={isHere || undefined}>
      <th role="rowheader" scope="row" className="min-w-0 py-2.5 pe-2 text-start align-top font-normal @max-lg:py-0">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span dir="auto" className="min-w-0 text-label font-semibold wrap-anywhere">{name}</span>
          {branch.protected && <span className={`${BADGE} bg-accent-tint text-accent`} data-protected="">{t('studio.branches.protected')}</span>}
          {branch.step && <span className={`${BADGE} border border-border text-secondary wrap-anywhere`} data-of-step="">{branch.step.name}</span>}
          {isHere && hasMany && <span className={`${BADGE} bg-fill-selected text-foreground`} data-you-are-here="">{t('studio.branches.here')}</span>}
          {inGit && <span className={`${BADGE} ${git!.state === 'waiting' ? 'bg-fill-selected text-foreground' : 'bg-destructive-tint text-destructive'}`} data-in-git-state={git!.state}>{t(inGit)}</span>}
        </span>
        {git && git.branch !== name && <span className="block text-label-sm text-secondary wrap-anywhere" data-called-in-git="">{t('studio.branches.git.called', { name: git.branch })}</span>}
      </th>
      <td role="cell" dir="auto" className={`${CELL} @max-lg:col-start-1`} title={formatDateTime(lastChange.at)} data-more-inside="" data-last-change="">{lastChangeWords(t, lastChange)}</td>
      <td role="cell" className={`${CELL} @max-lg:col-start-1 empty:@max-lg:hidden`} data-ahead={branch.ahead} data-behind={branch.behind}>{against !== null && <><span className="sr-only">{t('studio.branches.against', { name: main.name })}: </span>{branch.ahead + branch.behind === 0 ? against : <ShellLink href={comparisonPath(orgSlug, id, { of: main.id, from: main.version, to: branch.version })} className={LINK} title={t('studio.branches.compare.open')} data-compare-branch="">{against}</ShellLink>}</>}</td>
      <td role="cell" className="py-1.5 ps-2 text-end align-top @max-lg:col-start-2 @max-lg:row-span-3 @max-lg:row-start-1 @max-lg:py-0 @max-lg:ps-0">
        <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1.5">
          {branch.mayRelease && <span className={`${BADGE} bg-success-tint text-success`} data-may-release="">{t('studio.branches.mayRelease')}</span>}
          {isHere && into && <ShellLink href={bringPath(orgSlug, id, { into: into.id })} className={GO} aria-label={t('studio.promotions.bringOf', { source: name, target: into.name })} data-bring-into={into.name}><GitMerge aria-hidden="true" className="me-1.5 size-4 shrink-0" /><bdi className="min-w-0 wrap-anywhere">{t('studio.promotions.bringInto', { target: into.name })}</bdi></ShellLink>}
          {!isHere && <ShellLink href={studioProjectPath(orgSlug, id, 'git')} className={GO} aria-label={t('studio.branches.goThereTo', { name })} data-go-there="">{t('studio.branches.goThere')}</ShellLink>}
          {(may.rule || mayChange) && (
            <SpecMenu label={<span className="sr-only">{t('studio.branches.more', { name })}</span>} icon={Ellipsis} align="end">
              {mayChange && entry('rename', PencilLine, t('studio.branches.rename.menu'))}
              {may.rule && entry('rules', ShieldCheck, t('studio.branches.rules.menu'))}
              {mayChange && !isMain && entry('delete', Trash2, t('studio.branches.delete.menu'), 'text-destructive! data-[highlighted]:bg-destructive/10!')}
            </SpecMenu>
          )}
        </span>
      </td>
    </tr>
  )
}

const problemOf: ProblemOf = (_, error) => branchProblem(error)

/** Those that somebody deleted, for as long as they can be brought back. */
function Deleted({ client, params, deleted, mayChange, onDone }: Pick<BranchesProps, 'client' | 'params' | 'onDone'> & { deleted: readonly StudioBranch[]; mayChange: boolean }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<{ id: string; error: unknown } | null>(null)
  const press = usePress(problemOf)
  const once = useOnce()
  const bringBack = async ({ id, name }: StudioBranch) => {
    if (busy !== null) return
    const now = press()
    setBusy(id)
    setFailed(null)
    try {
      await once(id, (idempotencyKey) => client.call('studio.branches.bringBack', { params: { ...params, branchId: id } }, { idempotencyKey }))
      onDone(t('studio.branches.done.back', { name }))
    } catch (error) {
      setFailed({ id, error })
      now.failed(error)
    }
    setBusy(null)
  }
  return (
    <details className="min-w-0" data-deleted-branches={deleted.length}>
      <summary className={SUMMARY}>{t('studio.branches.deleted.title', { count: deleted.length, number: formatNumber(deleted.length) })}</summary>
      <ul role="list" className="mt-2 flex min-w-0 flex-col divide-y divide-border">
        {deleted.map((branch) => {
          const problem = failed?.id === branch.id ? branchProblem(failed.error) : null
          return (
            <li key={branch.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2" data-deleted-branch={branch.name}>
              <span className="min-w-0 flex-1 basis-48">
                <span dir="auto" className="text-label font-medium wrap-anywhere">{branch.name}</span>
                <span dir="auto" className="block text-label-sm text-secondary wrap-anywhere">{t(branch.deleted!.by?.name ? 'studio.branches.deleted.by' : 'studio.branches.deleted.at', { name: branch.deleted!.by?.name ?? '', time: formatDateTime(branch.deleted!.at), until: formatDateTime(branch.deleted!.goneAt) })}</span>
              </span>
              {mayChange && branch.mayChange && <SecondaryButton onClick={() => void bringBack(branch)} disabled={busy === branch.id} aria-label={t('studio.branches.deleted.bringBackOf', { name: branch.name })} data-bring-back=""><Undo2 aria-hidden="true" className="size-4" />{t('studio.branches.deleted.bringBack')}</SecondaryButton>}
              {problem && !problem.silent && <div className="basis-full"><RequestError problem={problem} /></div>}
            </li>
          )
        })}
      </ul>
    </details>
  )
}

export function Branches({ client, params, orgSlug, list, onAction, onDone, children }: BranchesProps & { children?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const { branches, deleted, may, outside } = list
  const main = branches[0]!
  const here = branches.find((branch) => branch.id === params.projectId) ?? main
  const into = list.next ? branches.find((branch) => branch.id === list.next) : here.isMain ? branches.find((branch) => branch.id !== here.id) : main
  const [words, setWords] = useFindInAddress('branch')
  const [most, setMost] = useMoreLines(LINES)
  const [body, goOn] = useFirstNew<HTMLTableSectionElement>()
  const found = useMemo(() => (words.trim() === '' ? branches : branches.filter(({ name }) => holdsWords(words, name))), [branches, words])
  /** Somebody else who works on another branch, to say it with a name. */
  const other = branches.find((branch) => branch.id !== here.id && branch.lastChange.by?.name && branch.lastChange.by.id !== here.lastChange.by?.id)
  return (
    <section className={`${CARD} @container`} aria-label={t('studio.branches.title')} data-branches={branches.length}>
      {branches.length + (outside?.branches.length ?? 0) > MANY && <TextField id={`${id}-find`} type="search" label={t('studio.branches.find')} value={words} maxLength={200} autoComplete="off" onChange={(event) => { setWords(event.target.value); setMost(LINES) }} data-find-branch="" />}
      <SaidHere>{words.trim() !== '' && <p className="text-label-sm text-secondary" data-found-branches={found.length}>{t('studio.branches.found', { count: found.length, number: formatNumber(found.length) })}</p>}</SaidHere>
      {found.length > 0 && (
        <table role="table" className="w-full table-fixed border-collapse @max-lg:block">
          <caption className="sr-only">{t('studio.branches.title')}</caption>
          <colgroup><col /><col className="w-[26%]" /><col className="w-[22%]" /><col className="w-[28%]" /></colgroup>
          <thead role="rowgroup" className="@max-lg:sr-only">
            <tr role="row">
              <th role="columnheader" scope="col" className={HEAD}>{t('studio.branches.column.branch')}</th>
              <th role="columnheader" scope="col" className={HEAD}>{t('studio.branches.column.lastChange')}</th>
              <th role="columnheader" scope="col" dir="auto" className={`${HEAD} wrap-anywhere`}>{t('studio.branches.against', { name: main.name })}</th>
              <th role="columnheader" scope="col" className={HEAD}><span className="sr-only">{t('studio.branches.column.do')}</span></th>
            </tr>
          </thead>
          <tbody role="rowgroup" ref={body} className="@max-lg:block">
            {found.slice(0, most).map((branch) => <Row key={branch.id} branch={branch} isHere={branch.id === here.id} main={main} orgSlug={orgSlug} may={may} hasMany={branches.length > 1} into={into} onAction={onAction} />)}
          </tbody>
        </table>
      )}
      {found.length > most && <button type="button" onClick={goOn(() => setMost(most + LINES))} className={`${LINK} min-h-8 w-fit`} data-more-branches="">{t('studio.branches.moreOf', { number: formatNumber(Math.min(LINES, found.length - most)) })}</button>}
      <p dir="auto" className="rounded-lg border border-border bg-sunken px-3 py-2.5 text-label-sm wrap-anywhere" data-branches-about="">
        {t('studio.branches.own')} {branches.length === 1 ? t('studio.branches.onlyOne') : other && t('studio.branches.notSeen', { name: other.lastChange.by!.name!, branch: other.name })} {goneWords(t, branches)}
      </p>
      {children}
      {outside && <InGitOnly outside={outside} words={words} mayChange={may.change} isFull={branches.length >= list.limit} onTakeIn={(branch) => onAction({ do: 'takeIn', branch })} />}
      {deleted.length > 0 && <Deleted client={client} params={params} deleted={deleted} mayChange={may.change} onDone={onDone} />}
    </section>
  )
}

/** The button of the page's head that begins a new one. `why`: the id of the words that say why there can be no other one. */
export function NewBranchButton({ onAction, why }: Pick<BranchesProps, 'onAction'> & { why?: string }) {
  const { t } = useTranslation()
  return (
    <button
      type="button" onClick={() => onAction({ do: 'make' })} disabled={why !== undefined} aria-describedby={why}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-accent-solid px-3 text-label-sm font-medium text-on-accent outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:opacity-60" data-new-branch=""
    >
      <Plus aria-hidden="true" className="size-4" />{t('studio.branches.new')}
    </button>
  )
}
