/**
 * Dropdown contents for the sidebar's "Customize" and "More" rows. Items only: SidebarPane wraps
 * them in a DropdownMenu. Every entry opens an existing view of the app.
 *
 * - Customize: what shapes the agent — Sources, Skills, Specs, Automations, Hooks.
 * - More: the session views that have no row of their own (statuses, labels, pinned, archived,
 *   board), Workflows (task.yaml runs, next to the board; hidden while "Use workflows" is off),
 *   What's New, the Output panel (MCP and hook logs), the keyboard shortcuts and Send feedback.
 */

import * as React from "react"
import { useTranslation } from "react-i18next"
import { Archive, Cake, CheckCircle2, ClipboardList, Compass, DatabaseZap, Flag, Keyboard, LayoutGrid, ListTodo, MessageSquareHeart, ScrollText, Tag, Workflow, Zap } from "lucide-react"
import {
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
  StyledDropdownMenuSubTrigger,
  StyledDropdownMenuSubContent,
  DropdownMenuSub,
} from "@/components/ui/styled-dropdown"
import type { SessionStatus } from "@/config/session-status-config"
import type { LabelTreeNode } from "@nexgile/shared/labels"
import { LabelIcon } from "@/components/ui/label-icon"

export function SidebarCustomizeMenu({
  onSources,
  onSkills,
  onSpecs,
  onAutomations,
  onHooks,
  onSteering,
}: {
  onSources: () => void
  onSkills: () => void
  onSpecs: () => void
  onAutomations: () => void
  onHooks: () => void
  /** Steering files (E6-1) */
  onSteering?: () => void
}) {
  const { t } = useTranslation()
  return (
    <>
      <StyledDropdownMenuItem onClick={onSources}>
        <DatabaseZap />
        <span className="flex-1">{t("sidebar.sources")}</span>
      </StyledDropdownMenuItem>
      <StyledDropdownMenuItem onClick={onSkills}>
        <Zap />
        <span className="flex-1">{t("sidebar.skills")}</span>
      </StyledDropdownMenuItem>
      <StyledDropdownMenuItem onClick={onSpecs}>
        <ClipboardList />
        <span className="flex-1">{t("specs.title")}</span>
      </StyledDropdownMenuItem>
      <StyledDropdownMenuItem onClick={onAutomations}>
        <ListTodo />
        <span className="flex-1">{t("sidebar.automations")}</span>
      </StyledDropdownMenuItem>
      <StyledDropdownMenuItem onClick={onHooks}>
        <Workflow />
        <span className="flex-1">{t("sidebar.hooks")}</span>
      </StyledDropdownMenuItem>
      {onSteering && (
        <StyledDropdownMenuItem onClick={onSteering}>
          <Compass />
          <span className="flex-1">{t("sidebar.steering")}</span>
        </StyledDropdownMenuItem>
      )}
    </>
  )
}

export function SidebarMoreMenu({
  hasWorkspace = true,
  sessionStatuses,
  labelTree,
  hasUnseenReleaseNotes,
  onStatus,
  onLabel,
  onPinned,
  onArchived,
  onBoard,
  onWorkflows,
  onWhatsNew,
  onKeyboardShortcuts,
  onSendFeedback,
  onOutput,
}: {
  /** False while the app runs without a workspace, whose statuses and labels the first two entries list */
  hasWorkspace?: boolean
  sessionStatuses: SessionStatus[]
  labelTree: LabelTreeNode[]
  hasUnseenReleaseNotes: boolean
  onStatus: (statusId: string) => void
  onLabel: (labelId: string) => void
  onPinned: () => void
  onArchived: () => void
  onBoard: () => void
  /** Absent while the workspace has "Use workflows" off: the entry is hidden. */
  onWorkflows?: () => void
  /** Absent where the host has no release notes (the web host, WEB-02) */
  onWhatsNew?: () => void
  onKeyboardShortcuts: () => void
  onSendFeedback?: () => void
  /** Output panel: MCP server and hook logs. Absent where the host hides that page */
  onOutput?: () => void
}) {
  const { t } = useTranslation()
  return (
    <>
      {hasWorkspace && (
        <>
          <DropdownMenuSub>
            <StyledDropdownMenuSubTrigger>
              <CheckCircle2 />
              <span className="flex-1">{t("sidebar.statuses")}</span>
            </StyledDropdownMenuSubTrigger>
            <StyledDropdownMenuSubContent>
              {sessionStatuses.map(state => (
                <StyledDropdownMenuItem key={state.id} onClick={() => onStatus(state.id)}>
                  <span className="flex size-4 items-center justify-center" style={{ color: state.resolvedColor }}>
                    {state.icon}
                  </span>
                  <span className="flex-1">{t(`status.${state.id}`, state.label)}</span>
                </StyledDropdownMenuItem>
              ))}
            </StyledDropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSub>
            <StyledDropdownMenuSubTrigger>
              <Tag />
              <span className="flex-1">{t("sidebar.labels")}</span>
            </StyledDropdownMenuSubTrigger>
            <StyledDropdownMenuSubContent>
              <StyledDropdownMenuItem onClick={() => onLabel("__all__")}>
                <span className="flex-1">{t("sidebar.allLabels")}</span>
              </StyledDropdownMenuItem>
              {labelTree.length > 0 && <StyledDropdownMenuSeparator />}
              <LabelItems nodes={labelTree} onLabel={onLabel} />
            </StyledDropdownMenuSubContent>
          </DropdownMenuSub>
        </>
      )}

      <StyledDropdownMenuItem onClick={onPinned}>
        <Flag />
        <span className="flex-1">{t("sidebar.pinned")}</span>
      </StyledDropdownMenuItem>
      <StyledDropdownMenuItem onClick={onArchived}>
        <Archive />
        <span className="flex-1">{t("sidebar.archived")}</span>
      </StyledDropdownMenuItem>
      <StyledDropdownMenuItem onClick={onBoard}>
        <LayoutGrid />
        <span className="flex-1">{t("kanban.board")}</span>
      </StyledDropdownMenuItem>
      {onWorkflows && (
        <StyledDropdownMenuItem onClick={onWorkflows}>
          <Workflow />
          <span className="flex-1">{t("workflows.title")}</span>
        </StyledDropdownMenuItem>
      )}

      <StyledDropdownMenuSeparator />

      {onWhatsNew && (
        <StyledDropdownMenuItem onClick={onWhatsNew}>
          <span className="relative">
            <Cake />
            {hasUnseenReleaseNotes && <span className="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-accent" />}
          </span>
          <span className="flex-1">{t("sidebar.whatsNew")}</span>
        </StyledDropdownMenuItem>
      )}
      {onOutput && (
        <StyledDropdownMenuItem onClick={onOutput}>
          <ScrollText />
          <span className="flex-1">{t("menu.output")}</span>
        </StyledDropdownMenuItem>
      )}
      <StyledDropdownMenuItem onClick={onKeyboardShortcuts}>
        <Keyboard />
        <span className="flex-1">{t("menu.keyboardShortcuts")}</span>
      </StyledDropdownMenuItem>
      {onSendFeedback && (
        <StyledDropdownMenuItem onClick={onSendFeedback}>
          <MessageSquareHeart />
          <span className="flex-1">{t("feedback.button")}</span>
        </StyledDropdownMenuItem>
      )}
    </>
  )
}

/** The label tree as menu items: a label with children opens a submenu that starts with itself */
function LabelItems({ nodes, onLabel }: { nodes: LabelTreeNode[]; onLabel: (labelId: string) => void }) {
  return (
    <>
      {nodes.map(node => node.children.length > 0 ? (
        <DropdownMenuSub key={node.fullId}>
          <StyledDropdownMenuSubTrigger>
            <LabelIcon label={node.label} hasChildren={node.children.length > 0} />
            <span className="flex-1">{node.label.name}</span>
          </StyledDropdownMenuSubTrigger>
          <StyledDropdownMenuSubContent>
            <StyledDropdownMenuItem onClick={() => onLabel(node.fullId)}>
              <LabelIcon label={node.label} hasChildren={node.children.length > 0} />
              <span className="flex-1">{node.label.name}</span>
            </StyledDropdownMenuItem>
            <StyledDropdownMenuSeparator />
            <LabelItems nodes={node.children} onLabel={onLabel} />
          </StyledDropdownMenuSubContent>
        </DropdownMenuSub>
      ) : (
        <StyledDropdownMenuItem key={node.fullId} onClick={() => onLabel(node.fullId)}>
          <LabelIcon label={node.label} hasChildren={node.children.length > 0} />
          <span className="flex-1">{node.label.name}</span>
        </StyledDropdownMenuItem>
      ))}
    </>
  )
}

