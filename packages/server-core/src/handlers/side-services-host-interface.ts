/**
 * What the channels `sideServices` (`handlers/rpc/side-services.ts`) need of the host that has databases beside a workspace (MCH-6): the cloud
 * runner. The desktop has none: there the databases are the person's own.
 */
import type { SideServiceChoice, SideServiceKind, SideServicesState } from '@nexgile/shared/protocol'

/** `by`: the person who asks, for the audit log. */
export interface ISideServicesHost {
  state(): SideServicesState
  /** Answers at once; the state says how it goes on. Throws in words that a person understands, also when somebody changed it since the person saw it (`seen`). */
  set(kind: SideServiceKind, choice: SideServiceChoice, by?: string, seen?: SideServiceChoice): SideServicesState
  /** Everything in it goes, of all threads, and it is filled again. */
  empty(kind: SideServiceKind, by?: string): SideServicesState
  /** The last lines that the server and the filling printed. */
  log(kind: SideServiceKind): string[]
  onState(listener: (state: SideServicesState) => void): void
}
