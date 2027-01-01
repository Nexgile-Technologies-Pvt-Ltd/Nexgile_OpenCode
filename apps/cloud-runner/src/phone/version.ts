/**
 * The Android tools that a workspace fetches for its phones (MCH-8), as Google gives them out for everybody to download, under its licence for the Android SDK
 * (https://developer.android.com/studio/terms), which a person of the organisation accepts first. docs/cloud/phone-apps.md says how to go to other versions.
 */
import type { AndroidSystem } from '@nexgile/shared/protocol'
import type { LayerArchive, LayerDescription } from '../layers/layer.ts'

const PLACE = 'https://dl.google.com/android/repository'
const archive = (path: string, sha256: string, bytes: number, top: string): LayerArchive => ({ url: `${PLACE}/${path}`, sha256, bytes, top })

/** Google gives the emulator for Linux on x86-64 alone. */
const EMULATOR_LAYER: LayerDescription = {
  name: 'android-emulator',
  version: '37.3.10',
  unpackedBytes: 480 << 20,
  leaves: [
    // Its window, and phones with other processors
    'lib64/qt', 'lib64/gles_llvmpipe', 'qemu/linux-x86_64/qemu-system-aarch64*', 'qemu/linux-x86_64/qemu-system-armel*', 'qemu/linux-x86_64/qemu-system-i386*',
    'qemu/linux-x86_64/qemu-system-x86_64',
    // What would send reports of its mistakes to its maker
    'crashpad_handler', 'crashreport',
  ],
  archives: { x64: archive('emulator-linux_x64-16970787.zip', 'a4405349d8a9c52136ab7861e5331dc40e85574bd91cb8889a298a2ff4c52e26', 350_068_887, 'emulator') },
}

const PLATFORM_TOOLS_LAYER: LayerDescription = {
  name: 'android-platform-tools',
  version: '37.0.3',
  unpackedBytes: 40 << 20,
  leaves: [],
  archives: { x64: archive('platform-tools_r37.0.3-linux.zip', '214548146cadb2ca3508143d8a1d4be4c59de5bb837253e3ede89ed74cf450d1', 9_571_024, 'platform-tools') },
}

/** The systems without Google's own apps: those come under other terms. */
const SYSTEM_LAYERS: Readonly<Record<AndroidSystem, LayerDescription>> = {
  'android-15': {
    name: 'android-15',
    version: 'r2',
    unpackedBytes: 1_700 << 20,
    leaves: [],
    archives: { x64: archive('sys-img/android/x86_64-35_r02.zip', '6dd7de33e63ef105cf2fabea6badda1dbe7665c96d8908e5f6e1407e63ff4556', 782_404_023, 'x86_64') },
  },
  'android-11': {
    name: 'android-11',
    version: 'r11',
    unpackedBytes: 3_190 * 2 ** 20,
    leaves: [],
    archives: { x64: archive('sys-img/android/x86_64-30_r11.zip', '8d591034a4244a920d7a3ec274bb1734dd6474a3d8c11d0fce902010db3a13aa', 676_379_777, 'x86_64') },
  },
}

export interface AndroidTools {
  emulator: LayerDescription
  platformTools: LayerDescription
  systems: Readonly<Record<AndroidSystem, LayerDescription>>
}
export const ANDROID_TOOLS: AndroidTools = { emulator: EMULATOR_LAYER, platformTools: PLATFORM_TOOLS_LAYER, systems: SYSTEM_LAYERS }
