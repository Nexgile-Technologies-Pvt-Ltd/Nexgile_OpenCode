/**
 * The branch in the bar of a project (BLD-8): which one the page is about, and the way to the others in the same view. It is there once a project
 * has a second branch, so a project with one looks as before.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, GitBranch, Lock } from 'lucide-react'
import type { StudioBranch, StudioBranchOfProject } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { navigateShell } from '../../shell/router'
import { menuRow } from '../../specs/components/SpecMenu'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { studioProjectPath, type ProjectView } from '../paths'
import { againstWords, branchProblem, lastChangeWords } from './words'

export interface BranchSwitchProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  projectId: string
  view: ProjectView
  branch: StudioBranchOfProject
}

/** So many stand in the menu: the main one, this one, and those that changed last. The page about Git has all of them. */
const SHOWN = 12

function List({ client, orgId, orgSlug, projectId, view }: Omit<BranchSwitchProps, 'branch'>) {
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.branches.list', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId])
  const { value, error, again } = useRead(read)
  if (error !== null) {
    const { key, values } = branchProblem(error)
    return (
      <>
        <p role="alert" className="max-w-72 px-3 py-2 text-label-sm" data-branches-problem="">{t(key, values)}</p>
        <Menu.Item className={menuRow} onSelect={(event) => { event.preventDefault(); again() }}>{t('common.retry')}</Menu.Item>
      </>
    )
  }
  if (!value) return <p role="status" className="px-3 py-2 text-label-sm text-secondary">{t('studio.branches.reading')}</p>
  const { branches } = value
  const shown = branches.slice(0, SHOWN)
  const here = branches.find(({ id }) => id === projectId)
  if (here && !shown.includes(here)) shown.splice(-1, 1, here)
  const row = (branch: StudioBranch) => (
    <Menu.Item
      key={branch.id} className={`${menuRow} items-start!`} textValue={branch.name} data-switch-to={branch.name} data-here={branch.id === projectId || undefined}
      onSelect={() => { if (branch.id !== projectId) navigateShell(studioProjectPath(orgSlug, branch.id, view)) }}
    >
      <Check aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${branch.id === projectId ? 'text-accent' : 'invisible'}`} />
      <span className="flex min-w-0 flex-col">
        <span dir="auto" className="font-medium wrap-anywhere">{branch.name}{branch.id === projectId && <span className="sr-only"> ({t('studio.branches.here')})</span>}</span>
        <span dir="auto" className="text-secondary wrap-anywhere">{[lastChangeWords(t, branch.lastChange), againstWords(t, branch)].filter(Boolean).join(' · ')}</span>
      </span>
    </Menu.Item>
  )
  return (
    <>
      <Menu.Group aria-label={t('studio.branches.title')} data-switch-branches={branches.length}>{shown.map(row)}</Menu.Group>
      <Menu.Separator className="mx-2 my-1 h-px bg-border" />
      <Menu.Item className={menuRow} onSelect={() => navigateShell(studioProjectPath(orgSlug, projectId, 'git'))} data-all-branches="">
        <GitBranch aria-hidden="true" className="size-4 shrink-0" />{branches.length > shown.length ? t('studio.branches.switch.all', { number: formatNumber(branches.length) }) : t('studio.branches.switch.page')}
      </Menu.Item>
    </>
  )
}

export function BranchSwitch({ branch, ...props }: BranchSwitchProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  if (branch.count < 2) return null
  return (
    <Menu.Root modal={false} open={isOpen} onOpenChange={setOpen}>
      <Menu.Trigger
        className="inline-flex min-h-8 max-w-full min-w-0 items-center gap-1.5 rounded-lg border text-start border-[color:var(--border-control)] bg-background px-2.5 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-accent-tint data-[state=open]:text-accent"
        aria-label={t(branch.protected ? 'studio.branches.switch.labelProtected' : 'studio.branches.switch.label', { name: branch.name })} data-branch-switch={branch.name}
      >
        <GitBranch aria-hidden="true" className="size-4 shrink-0 text-accent" />
        <span dir="auto" className="min-w-0 wrap-anywhere">{branch.name}</span>
        {branch.protected && <Lock aria-hidden="true" className="size-3.5 shrink-0" />}
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={6} collisionPadding={12} data-specs-segments="spacious" className="z-dropdown max-h-[min(30rem,var(--radix-dropdown-menu-content-available-height))] w-max max-w-[min(26rem,calc(100vw-1.5rem))] min-w-56 overflow-y-auto border border-border bg-background shadow-elev-2">
          <List {...props} />
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
