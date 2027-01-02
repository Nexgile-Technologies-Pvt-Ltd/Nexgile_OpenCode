import * as React from "react"
import { useTranslation } from "react-i18next"
import { useState, useCallback } from "react"
import { Check, FolderPlus, ExternalLink, ChevronDown, Trash2, LayoutGrid, LogOut, UserRound } from "lucide-react"
import { AnimatePresence } from "motion/react"
import { useSetAtom } from "jotai"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { fullscreenOverlayOpenAtom } from "@/atoms/overlay"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
} from "@/components/ui/styled-dropdown"
import { WorkspaceAvatar } from "@/components/ui/workspace-avatar"
import { FadingText } from "@/components/ui/fading-text"
import { CloudWorkspaceBadge } from "./CloudWorkspaceBadge"
import { WorkspaceCreationScreen } from "@/components/workspace"
import { RemoveWorkspaceDialog } from "@/components/workspace/RemoveWorkspaceDialog"
import { useWorkspaceIcon, useWorkspaceIcons } from "@/hooks/useWorkspaceIcon"
import { peekAppHost, type HostWorkspaceMenu } from "@/host"
import type { Workspace } from "../../../shared/types"

interface WorkspaceSwitcherProps {
  variant?: 'sidebar' | 'topbar'
  isCollapsed?: boolean
  workspaces: Workspace[]
  activeWorkspaceId: string | null
  onSelect: (workspaceId: string, openInNewWindow?: boolean) => void | Promise<void>
  onWorkspaceCreated?: (workspace: Workspace) => void
  onWorkspaceRemoved?: () => void
  /** workspaceId -> has unread */
  workspaceUnreadMap?: Record<string, boolean>
}

/**
 * WorkspaceSwitcher - Dropdown to select active workspace.
 *
 * Supports two trigger variants:
 * - sidebar: bottom-left selector trigger
 * - topbar: center top-bar selector trigger
 *
 * When the host gives its own workspace menu (WEB-04: the web host's cloud workspaces), the menu lists the host's
 * items, "All workspaces" and "New workspace", each a full page load, and no "Add workspace" or "Remove workspace".
 */
export function WorkspaceSwitcher(props: WorkspaceSwitcherProps) {
  // The host never changes once installed, so this branch is the same on every render
  const menu = peekAppHost()?.workspaceMenu
  if (menu) return <HostMenuWorkspaceSwitcher menu={menu} open={props.workspaces.find(w => w.id === props.activeWorkspaceId)} variant={props.variant} isCollapsed={props.isCollapsed} />
  return <LocalWorkspaceSwitcher {...props} />
}

/** The host's workspace menu (WEB-04 step 6) as the switcher's dropdown. Only the workspace that is `open` can say its icon: it is in its folder. */
function HostMenuWorkspaceSwitcher({ menu, open, variant = 'sidebar', isCollapsed = false }: { menu: HostWorkspaceMenu; open: Workspace | undefined; variant?: 'sidebar' | 'topbar'; isCollapsed?: boolean }) {
  const { t } = useTranslation()
  const { items, allHref, newHref, accountHref, signOut } = menu.useItems()
  const current = items.find(item => item.current)
  const name = current?.name ?? (menu.ChatHistory ? t('cloud.cowork.direct.chats') : undefined)
  const icon = useWorkspaceIcon(open)
  const go = (href: string) => window.location.assign(href)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-workspace-switcher={variant}
          data-host-menu=""
          title={name ?? undefined}
          aria-label={isCollapsed ? t('workspace.selectWorkspace') : undefined}
          className={cn(
            "titlebar-no-drag min-w-0 max-w-full flex items-center justify-start gap-2 rounded-md text-foreground hover:bg-fill-hover data-[state=open]:bg-fill-hover cursor-pointer",
            variant === 'topbar' ? "ml-1 h-control pl-1 pr-1.5 text-label font-medium" : "w-full px-2 py-1.5",
            isCollapsed && "h-9 w-9 shrink-0 justify-center p-0",
          )}
        >
          <span aria-hidden className="contents">
            <WorkspaceAvatar workspaceId={current?.id} workspaceName={name} src={icon} className="size-5 rounded-sm shadow-elev-0" fallbackClassName="rounded-sm" />
          </span>
          {!isCollapsed && (
            <>
              <span className="sr-only">{t('workspace.selectWorkspace')}: </span>
              <span className="truncate min-w-0 text-left">{name ?? t('cloud.agents.switcher.all')}</span>
              <ChevronDown data-slot="chevron" className="size-3.5 text-tertiary shrink-0" />
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent align={variant === 'topbar' ? 'center' : 'start'} sideOffset={variant === 'topbar' ? 6 : 4} minWidth="min-w-64">
        {items.map(item => (
          <StyledDropdownMenuItem key={item.id} onClick={() => go(item.href)} className={cn("justify-between", item.current && "bg-foreground/10")} data-workspace-item={item.id}>
            <div className="flex items-center gap-3 font-sans min-w-0 flex-1">
              <WorkspaceAvatar workspaceId={item.id} workspaceName={item.name} src={item.current ? icon : undefined} className="h-5 w-5 rounded-full ring-1 ring-border/50" fallbackClassName="rounded-full text-xs" />
              <span className="truncate">{item.name}</span>
              <span className="shrink-0 text-label-sm text-tertiary">{item.state}</span>
            </div>
            {item.current && <Check className="h-3.5 w-3.5" aria-label={t('cloud.agents.switcher.current')} />}
          </StyledDropdownMenuItem>
        ))}
        {items.length > 0 && <StyledDropdownMenuSeparator />}
        <StyledDropdownMenuItem onClick={() => go(allHref)} className="font-sans">
          <LayoutGrid className="h-4 w-4" />
          {t('cloud.agents.switcher.all')}
        </StyledDropdownMenuItem>
        {newHref && (
          <StyledDropdownMenuItem onClick={() => go(newHref)} className="font-sans">
            <FolderPlus className="h-4 w-4" />
            {t('cloud.agents.newWorkspace')}
          </StyledDropdownMenuItem>
        )}
        {(accountHref || signOut) && <StyledDropdownMenuSeparator />}
        {accountHref && (
          <StyledDropdownMenuItem onClick={() => go(accountHref)} className="font-sans" data-host-menu-item="account">
            <UserRound className="h-4 w-4" />
            {t('cloud.agents.switcher.account')}
          </StyledDropdownMenuItem>
        )}
        {signOut && (
          <StyledDropdownMenuItem onClick={() => signOut()} className="font-sans" data-host-menu-item="sign-out">
            <LogOut className="h-4 w-4" />
            {t('cloud.agents.switcher.signOut')}
          </StyledDropdownMenuItem>
        )}
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}

function LocalWorkspaceSwitcher({
  variant = 'sidebar',
  isCollapsed = false,
  workspaces,
  activeWorkspaceId,
  onSelect,
  onWorkspaceCreated,
  onWorkspaceRemoved,
  workspaceUnreadMap,
}: WorkspaceSwitcherProps) {
  const { t } = useTranslation()
  const [showCreationScreen, setShowCreationScreen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [pendingRemoval, setPendingRemoval] = useState<Workspace | null>(null)
  const setFullscreenOverlayOpen = useSetAtom(fullscreenOverlayOpenAtom)
  const selectedWorkspace = workspaces.find(w => w.id === activeWorkspaceId)
  const workspaceIconMap = useWorkspaceIcons(workspaces)

  const hasUnreadInOtherWorkspaces = React.useMemo(() => {
    if (!activeWorkspaceId || !workspaceUnreadMap) return false
    return workspaces.some((workspace) => workspace.id !== activeWorkspaceId && workspaceUnreadMap[workspace.id])
  }, [workspaces, activeWorkspaceId, workspaceUnreadMap])

  const handleNewWorkspace = () => {
    setShowCreationScreen(true)
    setFullscreenOverlayOpen(true)
  }

  const handleWorkspaceCreated = (workspace: Workspace) => {
    setShowCreationScreen(false)
    setFullscreenOverlayOpen(false)
    toast.success(t(workspace.cloud ? 'toast.openedWorkspace' : 'toast.createdWorkspace', { name: workspace.name }))
    onWorkspaceCreated?.(workspace)
    onSelect(workspace.id)
  }

  /** Close the menu, then ask in RemoveWorkspaceDialog (rendered outside the menu). */
  const handleRemoveWorkspace = useCallback((workspace: Workspace) => {
    if (workspace.id === activeWorkspaceId) {
      toast.error(t('toast.cannotRemoveActiveWorkspace'))
      return
    }
    setMenuOpen(false)
    setPendingRemoval(workspace)
  }, [activeWorkspaceId, t])

  const handleCloseCreationScreen = useCallback(() => {
    setShowCreationScreen(false)
    setFullscreenOverlayOpen(false)
  }, [setFullscreenOverlayOpen])

  return (
    <>
      {/* Full-screen workspace creation overlay */}
      <AnimatePresence>
        {showCreationScreen && (
          <WorkspaceCreationScreen
            onWorkspaceCreated={handleWorkspaceCreated}
            onClose={handleCloseCreationScreen}
          />
        )}
      </AnimatePresence>

      <RemoveWorkspaceDialog
        workspace={pendingRemoval}
        iconUrl={pendingRemoval ? workspaceIconMap.get(pendingRemoval.id) : undefined}
        onClose={() => setPendingRemoval(null)}
        onRemoved={onWorkspaceRemoved}
      />

      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          {variant === 'topbar' ? (
            <button
              type="button"
              data-workspace-switcher="topbar"
              className="titlebar-no-drag ml-1 min-w-0 max-w-full flex items-center justify-start gap-2 h-control pl-1 pr-1.5 rounded-md text-label font-medium text-foreground hover:bg-fill-hover data-[state=open]:bg-fill-hover transition-[background-color] duration-micro ease-out-subtle hover:duration-instant cursor-pointer"
            >
              {/* Named "Select Workspace: My Workspace", so the name it shows is part of its name (WCAG 2.5.3) */}
              <span className="sr-only">{t('workspace.selectWorkspace')}: </span>
              <span aria-hidden className="contents">
                <WorkspaceAvatar
                  workspaceId={selectedWorkspace?.id}
                  workspaceName={selectedWorkspace?.name}
                  src={selectedWorkspace ? workspaceIconMap.get(selectedWorkspace.id) : undefined}
                  className="size-5 rounded-sm shadow-elev-0"
                  fallbackClassName="rounded-sm"
                />
              </span>
              <span className="truncate min-w-0 text-left">{selectedWorkspace?.name || t('workspaceSwitcher.workspace')}</span>
              {selectedWorkspace?.cloud && <CloudWorkspaceBadge />}
              <ChevronDown data-slot="chevron" className="size-3.5 text-tertiary shrink-0" />
              {hasUnreadInOtherWorkspaces && <span className="size-1.5 rounded-full bg-accent-solid shrink-0" />}
            </button>
          ) : (
            <button
              className={cn(
                "flex items-center gap-1 w-full min-w-0 justify-start px-2 py-1.5 rounded-md",
                "text-foreground hover:bg-foreground/5 data-[state=open]:bg-foreground/5 transition-colors duration-150",
                "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                isCollapsed && "h-9 w-9 shrink-0 justify-center p-0"
              )}
              // Collapsed it shows only the avatar and is named by its label; open, by its text (as above)
              aria-label={isCollapsed ? t('workspace.selectWorkspace') : undefined}
            >
              <span aria-hidden className="contents">
                <WorkspaceAvatar
                  workspaceId={selectedWorkspace?.id}
                  workspaceName={selectedWorkspace?.name}
                  src={selectedWorkspace ? workspaceIconMap.get(selectedWorkspace.id) : undefined}
                  className="h-4 w-4 rounded-full ring-1 ring-border/50"
                  fallbackClassName="rounded-full"
                />
              </span>
              {!isCollapsed && (
                <>
                  <span className="sr-only">{t('workspace.selectWorkspace')}: </span>
                  <FadingText className="ml-1 font-sans min-w-0 text-sm" fadeWidth={36}>
                    {selectedWorkspace?.name || t('workspaceSwitcher.selectWorkspace')}
                  </FadingText>
                  {selectedWorkspace?.cloud && <CloudWorkspaceBadge className="ml-1" />}
                  <ChevronDown className="h-3 w-3 opacity-50 shrink-0" />
                </>
              )}
            </button>
          )}
        </DropdownMenuTrigger>

        <StyledDropdownMenuContent
          align={variant === 'topbar' ? 'center' : 'start'}
          sideOffset={variant === 'topbar' ? 6 : 4}
          minWidth={variant === 'topbar' ? 'min-w-64' : undefined}
          // The remove dialog takes focus; don't pull it back to the trigger
          onCloseAutoFocus={(event) => { if (pendingRemoval) event.preventDefault() }}
        >
          {workspaces.map((workspace) => {
            return (
              <StyledDropdownMenuItem
                key={workspace.id}
                onClick={(e) => {
                  const openInNewWindow = e.metaKey || e.ctrlKey
                  onSelect(workspace.id, openInNewWindow)
                }}
                className={cn(
                  "justify-between group",
                  activeWorkspaceId === workspace.id && "bg-foreground/10",
                )}
              >
                <div className="flex items-center gap-3 font-sans min-w-0 flex-1">
                  <WorkspaceAvatar
                    workspaceId={workspace.id}
                    workspaceName={workspace.name}
                    src={workspaceIconMap.get(workspace.id)}
                    className="h-5 w-5 rounded-full ring-1 ring-border/50"
                    fallbackClassName="rounded-full text-xs"
                  />
                  <span className="truncate">{workspace.name}</span>
                  {workspace.cloud && <CloudWorkspaceBadge />}
                  {workspaceUnreadMap?.[workspace.id] && <span className="h-2 w-2 rounded-full bg-accent shrink-0" />}
                </div>
                <div className="flex items-center gap-1">
                  {/* Action buttons - only visible on hover for non-active workspaces. */}
                  {activeWorkspaceId !== workspace.id && (
                    <button
                      data-touch-reveal="true"
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-destructive/20 hover:text-destructive transition-opacity"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleRemoveWorkspace(workspace)
                      }}
                      title={t("workspace.removeWorkspace")}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {activeWorkspaceId !== workspace.id && (
                    <button
                      data-touch-reveal="true"
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-foreground/10 transition-opacity"
                      onClick={(e) => {
                        e.stopPropagation()
                        onSelect(workspace.id, true)
                      }}
                      title={t("sidebarMenu.openInNewWindow")}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {activeWorkspaceId === workspace.id && (
                    <Check className="h-3.5 w-3.5" />
                  )}
                </div>
              </StyledDropdownMenuItem>
            )
          })}

          {/* Separator and New Workspace option */}
          <StyledDropdownMenuSeparator />
          <StyledDropdownMenuItem
            onClick={handleNewWorkspace}
            className="font-sans"
          >
            <FolderPlus className="h-4 w-4" />
            {t("workspace.addWorkspace")}
          </StyledDropdownMenuItem>
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
