/**
 * Whether this workspace's machine can run phones (MCH-8): an emulator is quick only where the processor's virtualisation is passed on to the container
 * (`/dev/kvm`). Without it a phone takes ten minutes to start and seconds for each touch, so none is offered there. docs/cloud/phone-apps.md has the places.
 */
import { closeSync, openSync } from 'node:fs'

const KVM = '/dev/kvm'

export interface PhonePlace {
  /** Why there can be none, in words; null: there can. */
  reason: string | null
  /** What the emulator gets of the machine. */
  devices: string[]
  /** A machine without virtualisation that starts phones all the same (`PhoneTrial`). */
  isSlow: boolean
}

/** For a try-out of this part where there is no virtualisation, in development only (`NEXGILE_RUNNER_PHONES_ON_TRIAL`): made-up phones (`trial.ts`), or real ones that take minutes. */
export type PhoneTrial = 'made-up' | 'without-kvm'

export function phonePlace({ arch = process.arch as string, kvm = KVM, trial = null }: { arch?: string; kvm?: string; trial?: PhoneTrial | null } = {}): PhonePlace {
  if (trial === 'made-up') return { reason: null, devices: [], isSlow: false }
  const no = (reason: string): PhonePlace => ({ reason, devices: [], isSlow: false })
  if (arch !== 'x64') return no('The machine of this workspace has an ARM processor, and there is no Android emulator for Linux on ARM.')
  try {
    closeSync(openSync(kvm, 'r+'))
    return { reason: null, devices: [kvm], isSlow: false }
  } catch (error) {
    if (trial === 'without-kvm') return { reason: null, devices: [], isSlow: true }
    return no((error as NodeJS.ErrnoException).code === 'EACCES'
      ? 'The machine of this workspace has virtualisation, but the workspace may not use it (/dev/kvm).'
      : 'The machine of this workspace does not pass on the virtualisation of its processor (/dev/kvm). Without it a phone would take many minutes to start.')
  }
}
