import { atom } from 'jotai'

/**
 * The active workspace's "Use workflows" setting (Settings → Workspace). Loaded by AppShell with
 * the other workspace settings; off hides the Workflows view entry and the /workflow-run command.
 */
export const workflowsEnabledAtom = atom<boolean>(true)
