/**
 * What the sidebar's "Customize" and "More" hold. The sidebar shows them as dropdowns (../app-shell/SidebarNavMenus.tsx); a
 * phone, which has no sidebar, as pages of the menu in its top bar (./MobileAppMenu.tsx, EVR-2).
 */
import { Archive, Cake, ClipboardList, Compass, DatabaseZap, Flag, Keyboard, LayoutGrid, ListTodo, MessageSquareHeart, ScrollText, Workflow, Zap } from "lucide-react"
import type { MenuPlace } from "./types"

export interface CustomizeActions {
  onSources: () => void
  onSkills: () => void
  onSpecs: () => void
  onAutomations: () => void
  onHooks: () => void
  /** Steering files (E6-1) */
  onSteering?: () => void
}

export interface MoreActions {
  hasUnseenReleaseNotes: boolean
  onPinned: () => void
  onArchived: () => void
  onBoard: () => void
  /** Absent while the workspace has "Use workflows" off: the entry is hidden. */
  onWorkflows?: () => void
  /** Absent where the host has no release notes (the web host, WEB-02) */
  onWhatsNew?: () => void
  onKeyboardShortcuts?: () => void
  onSendFeedback?: () => void
  /** Output panel: MCP server and hook logs. Absent where the host hides that page */
  onOutput?: () => void
}

type Translate = (key: string) => string

/** What "Customize" holds: in the sidebar's dropdown, and on a page of the phone's menu (EVR-2). */
export function customizePlaces(t: Translate, { onSources, onSkills, onSpecs, onAutomations, onHooks, onSteering }: CustomizeActions): MenuPlace[] {
  return [
    { id: "sources", title: t("sidebar.sources"), icon: <DatabaseZap />, open: onSources },
    { id: "skills", title: t("sidebar.skills"), icon: <Zap />, open: onSkills },
    { id: "specs", title: t("specs.title"), icon: <ClipboardList />, open: onSpecs },
    { id: "automations", title: t("sidebar.automations"), icon: <ListTodo />, open: onAutomations },
    { id: "hooks", title: t("sidebar.hooks"), icon: <Workflow />, open: onHooks },
    ...(onSteering ? [{ id: "steering", title: t("sidebar.steering"), icon: <Compass />, open: onSteering }] : []),
  ]
}

/** What "More" holds under the statuses and labels, which a phone has in the filter of its list. */
export function morePlaces(t: Translate, { hasUnseenReleaseNotes, onPinned, onArchived, onBoard, onWorkflows, onWhatsNew, onKeyboardShortcuts, onSendFeedback, onOutput }: MoreActions): { views: MenuPlace[]; app: MenuPlace[] } {
  return {
    views: [
      { id: "pinned", title: t("sidebar.pinned"), icon: <Flag />, open: onPinned },
      { id: "archived", title: t("sidebar.archived"), icon: <Archive />, open: onArchived },
      { id: "board", title: t("kanban.board"), icon: <LayoutGrid />, open: onBoard },
      ...(onWorkflows ? [{ id: "workflows", title: t("workflows.title"), icon: <Workflow />, open: onWorkflows }] : []),
    ],
    app: [
      ...(onWhatsNew ? [{
        id: "whats-new",
        title: t("sidebar.whatsNew"),
        icon: (
          <span className="relative">
            <Cake />
            {hasUnseenReleaseNotes && <span className="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-accent" />}
          </span>
        ),
        open: onWhatsNew,
      }] : []),
      ...(onOutput ? [{ id: "output", title: t("menu.output"), icon: <ScrollText />, open: onOutput }] : []),
      ...(onKeyboardShortcuts ? [{ id: "keyboard-shortcuts", title: t("menu.keyboardShortcuts"), icon: <Keyboard />, open: onKeyboardShortcuts }] : []),
      ...(onSendFeedback ? [{ id: "feedback", title: t("feedback.button"), icon: <MessageSquareHeart />, open: onSendFeedback }] : []),
    ],
  }
}
