/**
 * What the machine of a cloud workspace has beside its commands, for the agent's instructions (`prompts/environment-section.ts`): Docker and system
 * packages (MCH-5), databases (MCH-6), and phones (MCH-8). The cloud runner says it (`setWorkspaceMachine`); nobody does so on the desktop. Read each time instructions
 * are written, because a person may turn each of them on and off while chats are open.
 */
export interface WorkspaceDatabase {
  /** "PostgreSQL 16" */
  name: string
  kind: 'postgres' | 'mysql' | 'redis'
  port: number
  /** The variables in which every command finds it. */
  variables: readonly string[]
}

export interface WorkspaceMachineFacts {
  docker: boolean
  packages: boolean
  /** Those that are on; null: this workspace cannot have any. */
  databases: readonly WorkspaceDatabase[] | null
  /** Phones for the apps that it builds (MCH-8), with Android or, on a Mac (MCH-11), iPhones: why none can start now, or null when one can. Null or absent: it has none. */
  phones?: { reason: string | null; isIphone?: true } | null
  /**
   * Whether people entered secrets for the workspace; `never`: the platform gives it none, because an agent of Specs, of Studio or of a review works in it. Not their names:
   * a Viewer may read the instructions of a mode (`modes:systemPrompt`), and not those.
   */
  secrets?: 'some' | 'none' | 'never'
  /** The organisation has environments that are built ahead (MCH-3), and this workspace did not begin from one: what somebody installs here has to be installed in the next one again. */
  couldBePrepared?: boolean
}

let read: (() => WorkspaceMachineFacts) | null = null

export function setWorkspaceMachine(next: (() => WorkspaceMachineFacts) | null): void {
  read = next
}

export const workspaceMachine = (): WorkspaceMachineFacts | undefined => read?.()
