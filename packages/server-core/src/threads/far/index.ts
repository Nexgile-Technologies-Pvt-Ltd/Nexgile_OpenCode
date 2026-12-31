/** Threads on machines of their own (MCH-2), as the cloud runner uses them (apps/cloud-runner/src/thread-machine.ts). It loads the engine. */
export { decodeWire, encodeWire } from '../../transport/codec'
export { bringThread, ThreadGuest, type GuestHost } from './guest'
export { GuestThreadRunner } from './guest-runner'
export type { FarOptions } from './home-runner'
export { takeSignIns } from './kit'
export { LineError, type MachineLine, type SeenMachine, type WorkspaceLine } from './line'
export type { HomeMessage, MachineMessage, Note, Person, SignIn } from './protocol'
export { FarRouter, PUSHED_ON } from './router'
