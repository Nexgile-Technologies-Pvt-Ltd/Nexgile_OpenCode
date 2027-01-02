/**
 * Automations Atom
 *
 * Simple atom for storing parsed workspace automations.
 * AppShell populates this when automations.json is loaded from the workspace root.
 * MainContentPanel reads from it for automation detail display.
 */

import { atom } from 'jotai'
import type { AutomationListItem } from '../components/automations/types'

/**
 * Atom to store the current workspace's parsed automations.
 * AppShell loads automations.json, parses via parseAutomationsConfig(), and sets this atom.
 */
export const automationsAtom = atom<AutomationListItem[]>([])

/**
 * Whose automations `automationsAtom` holds, and whether the server told them. Before that an automation which is not among them (a link of
 * an email opens one) is not known to be gone.
 */
export const automationsReadAtom = atom<{ workspaceId: string; isTold: boolean } | null>(null)

/**
 * Problems in automations.json that no listed automation shows (the whole file
 * isn't valid JSON, an event value isn't a list, …). Row-level problems ride on
 * AutomationListItem.issues. The list panel shows these in its banner.
 */
export const automationLoadIssuesAtom = atom<string[]>([])
