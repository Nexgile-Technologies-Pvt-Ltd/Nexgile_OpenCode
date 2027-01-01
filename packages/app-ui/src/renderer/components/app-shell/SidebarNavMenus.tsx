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
import { CheckCircle2, Tag } from "lucide-react"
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
import { customizePlaces, morePlaces, type CustomizeActions, type MoreActions } from "../app-menu/sidebar-places"
import type { MenuPlace } from "../app-menu/types"

export function PlaceItems({ places }: { places: MenuPlace[] }) {
  return places.map(place => (
    <StyledDropdownMenuItem key={place.id} onClick={place.open}>
      {place.icon}
      <span className="flex-1">{place.title}</span>
    </StyledDropdownMenuItem>
  ))
}

export function SidebarCustomizeMenu(actions: CustomizeActions) {
  const { t } = useTranslation()
  return <PlaceItems places={customizePlaces(t, actions)} />
}

export function SidebarMoreMenu({ hasWorkspace = true, sessionStatuses, labelTree, onStatus, onLabel, ...actions }: MoreActions & {
  /** False while the app runs without a workspace, whose statuses and labels the first two entries list */
  hasWorkspace?: boolean
  sessionStatuses: SessionStatus[]
  labelTree: LabelTreeNode[]
  onStatus: (statusId: string) => void
  onLabel: (labelId: string) => void
}) {
  const { t } = useTranslation()
  const { views, app } = morePlaces(t, actions)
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

      <PlaceItems places={views} />
      <StyledDropdownMenuSeparator />
      <PlaceItems places={app} />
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

