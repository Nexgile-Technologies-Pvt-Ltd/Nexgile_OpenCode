import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronDown, ExternalLink, ListTodo, Power } from 'lucide-react'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { CoworkSpecs, CoworkSpecsProject } from '@nexgile/shared/specs/cowork-specs'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@/components/ui/styled-dropdown'
import { getAppHost, useRoleAllows } from '@/host'
import { cn } from '@/lib/utils'
import { COMPOSER_META_CHIP } from './composer-styles'

/** A project's page in Specs: on this site, or, from the desktop app, on the cloud that this computer is signed in to. */
async function openProject(project: CoworkSpecsProject, workspaceId: string): Promise<void> {
  const site = getAppHost().capabilities.kind === 'web' ? window.location.origin : (await window.electronAPI.getCloudSpecsStatus(workspaceId)).address
  await window.electronAPI.openUrl(new URL(project.path, site ?? undefined).href)
}

export interface CoworkSpecsLineProps {
  specs: CoworkSpecs
  workspaceId: string
  onSwitch: (on: boolean) => Promise<void>
  className?: string
}

/**
 * A small line over the message box: "Knows the specs of Storefront checkout" (CWK-1). Its menu has the projects, each of
 * which opens in Specs, and the workspace's own switch for those who may turn it. On a computer whose folder belongs to a
 * project it is one press that lets the chats have the specs. It says so when the specs do not answer, or are switched off for
 * the workspace. With nothing to know there is no line.
 */
export function CoworkSpecsLine({ specs, workspaceId, onSwitch, className }: CoworkSpecsLineProps) {
  const { t } = useTranslation()
  const maySwitch = useRoleAllows(RPC_CHANNELS.coworkSpecs.SET_ENABLED)
  const [isBusy, setIsBusy] = React.useState(false)
  // The first project by name, and how many there are besides
  const name = specs.projects[0]?.name ?? ''
  const count = specs.projects.length - 1
  const { state } = specs
  const isOff = state === 'off' && specs.offBy === 'workspace'
  if (state === 'none' || (state === 'off' && !isOff)) return null

  const switchTo = async (on: boolean) => {
    setIsBusy(true)
    try {
      await onSwitch(on)
    } catch (error) {
      toast.error(t('chat.coworkSpecs.switchFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setIsBusy(false)
    }
  }
  const open = (project: CoworkSpecsProject) => {
    openProject(project, workspaceId).catch(error => toast.error(t('chat.coworkSpecs.openFailed'), { description: error instanceof Error ? error.message : String(error) }))
  }

  const icon = <ListTodo aria-hidden className={cn('size-3.5 shrink-0', state === 'on' ? 'text-accent' : 'text-tertiary')} />
  const line = (words: string) => <span className="min-w-0 truncate">{words}</span>
  const chip = cn(COMPOSER_META_CHIP, 'min-w-0 max-w-full shrink pl-2')
  const row = (children: React.ReactNode) => (
    <div className={cn('flex min-w-0 items-center gap-1.5 px-px', className)} data-cowork-specs={state}>{children}</div>
  )

  if (state === 'unreachable') return row(<span className={chip}>{icon}{line(t('chat.coworkSpecs.unreachable'))}</span>)
  if (isOff) {
    return row(
      <span className={chip}>
        {icon}
        {line(t('chat.coworkSpecs.off'))}
        {maySwitch && <TextAction label={t('chat.coworkSpecs.switchOn')} disabled={isBusy} onPress={() => void switchTo(true)} />}
      </span>,
    )
  }
  if (state === 'offer') {
    return row(
      <span className={chip}>
        {icon}
        {line(t('chat.coworkSpecs.offer', { name, count }))}
        <TextAction label={t('chat.coworkSpecs.use')} disabled={isBusy} onPress={() => void switchTo(true)} />
        <TextAction label={t('chat.coworkSpecs.notNow')} disabled={isBusy} onPress={() => void switchTo(false)} isQuiet />
      </span>,
    )
  }
  return row(
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn(chip, 'cursor-pointer')} data-cowork-specs-menu>
          {icon}
          {line(t('chat.coworkSpecs.knows', { name, count }))}
          <ChevronDown aria-hidden className="size-3.5 shrink-0 text-tertiary" />
        </button>
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent align="start" side="top" className="max-w-[min(360px,calc(100vw-24px))]">
        {specs.projects.map(project => (
          <StyledDropdownMenuItem key={project.id} onClick={() => open(project)} data-cowork-specs-project={project.key}>
            <ExternalLink aria-hidden />
            <span className="min-w-0 truncate">{t('chat.coworkSpecs.open', { name: project.name })}</span>
            <span className="ml-auto shrink-0 pl-3 text-label-sm text-tertiary">{project.key}</span>
          </StyledDropdownMenuItem>
        ))}
        {maySwitch && (
          <>
            <StyledDropdownMenuSeparator />
            <StyledDropdownMenuItem onClick={() => void switchTo(false)} disabled={isBusy} data-cowork-specs-off>
              <Power aria-hidden />
              {t('chat.coworkSpecs.switchOff')}
            </StyledDropdownMenuItem>
          </>
        )}
      </StyledDropdownMenuContent>
    </DropdownMenu>,
  )
}

function TextAction({ label, disabled, onPress, isQuiet }: { label: string; disabled: boolean; onPress: () => void; isQuiet?: boolean }) {
  return (
    <button type="button" onClick={onPress} disabled={disabled} className={cn('shrink-0 underline underline-offset-2 disabled:opacity-50', isQuiet ? 'text-tertiary' : 'text-foreground')}>
      {label}
    </button>
  )
}
