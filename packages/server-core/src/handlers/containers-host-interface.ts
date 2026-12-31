/**
 * What the channels `containers` (`handlers/rpc/containers.ts`) need of the host that has Docker and the system packages of
 * a workspace (MCH-5): the cloud runner. The desktop has none: there both are the person's own.
 */
import type { WorkspaceMachineState } from '@nexgile/shared/protocol'

export interface IContainersHost {
  state(): WorkspaceMachineState
  /** The workspace's own switch for Docker; off ends it and its containers. */
  setOn(isOn: boolean): Promise<WorkspaceMachineState>
  /** Deletes all images, containers and volumes. */
  reset(): Promise<WorkspaceMachineState>
  /** Resolves once they are installed; throws with what the installation said. */
  addPackages(names: readonly string[]): Promise<WorkspaceMachineState>
  removePackages(names: readonly string[]): Promise<WorkspaceMachineState>
  onState(listener: (state: WorkspaceMachineState) => void): void
}
