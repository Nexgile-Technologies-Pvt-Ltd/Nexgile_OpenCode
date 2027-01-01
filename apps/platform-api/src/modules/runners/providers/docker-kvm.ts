/**
 * MCH-8: a machine's virtualisation (`/dev/kvm`) for the containers of its workspaces, so that phones start in them (docs/cloud/phone-apps.md). Only where whoever
 * runs the machine asked for it: with it a workspace's container reaches one more part of the machine's kernel. In the container only the program of a phone gets it,
 * a thread's commands do not (cloud-runner's src/phone/program.ts).
 */
import { statSync } from 'node:fs'
import { RESOURCE_CLASSES, type ResourceClass } from '../provider.ts'

export const KVM_DEVICE = '/dev/kvm'
/** What a phone needs is more than smaller workspaces have (cloud-runner's src/phone/phones.ts). */
const LEAST_MIB = 8_192

/** What stands in the way on this machine, in words for whoever runs it. */
export class NoKvm extends Error {
  override readonly name = 'NoKvm'
}

export type Look = (path: string) => { mode: number; gid: number; isCharacterDevice(): boolean }

/** What Docker is told for a workspace of this size. Throws `NoKvm`. */
export function kvmArgs(size: ResourceClass, look: Look = statSync): string[] {
  if (RESOURCE_CLASSES[size].memoryMiB < LEAST_MIB) return []
  const group = groupOfKvm(look)
  return ['--device', KVM_DEVICE, ...(group === null ? [] : ['--group-add', String(group)])]
}

/** The group of this machine whose members may use the device; null: everybody may. Throws `NoKvm` when no workspace can. */
export function groupOfKvm(look: Look = statSync): number | null {
  let device: ReturnType<Look>
  try {
    device = look(KVM_DEVICE)
  } catch {
    throw new NoKvm(`This machine has no ${KVM_DEVICE}. Its processor's virtualisation is switched off in its firmware, or it is a virtual machine that does not pass it on.`)
  }
  if (!device.isCharacterDevice()) throw new NoKvm(`${KVM_DEVICE} of this machine is not a device.`)
  if ((device.mode & 0o006) === 0o006) return null
  // the group root would open far more than this device
  if (device.gid === 0 || (device.mode & 0o060) !== 0o060) throw new NoKvm(`${KVM_DEVICE} of this machine is for root alone. Give it to a group of its own: chgrp kvm ${KVM_DEVICE} && chmod 660 ${KVM_DEVICE}, and the same as a rule of udev.`)
  return device.gid
}
