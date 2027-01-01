/**
 * What the channels `containers` (`handlers/rpc/containers.ts`) need of the host that has Docker and the system packages of
 * a workspace (MCH-5): the cloud runner. The desktop has none: there both are the person's own.
 */
import type { WorkspaceMachineState } from '@nexgile/shared/protocol'

/** `by`: the person who asks, for the audit log. */
export interface IContainersHost {
  state(): WorkspaceMachineState
  /** The workspace's own switch for Docker; off ends it and its containers. */
  setOn(isOn: boolean, by?: string): Promise<WorkspaceMachineState>
  /** Deletes all images, containers and volumes. */
  reset(by?: string): Promise<WorkspaceMachineState>
  /** Starts the installation; the state says how it goes, and why it did not work. */
  addPackages(names: readonly string[], by?: string): Promise<WorkspaceMachineState>
  removePackages(names: readonly string[], by?: string): Promise<WorkspaceMachineState>
  /** The system of the image again, without any package that was added. */
  resetPackages(by?: string): Promise<WorkspaceMachineState>
  onState(listener: (state: WorkspaceMachineState) => void): void
}
