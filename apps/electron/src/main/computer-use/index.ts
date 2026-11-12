/**
 * Computer use in the desktop app: the platform host the session manager's
 * `computer_use` tool drives (see @nexgile/shared/computer-use).
 */

import type { ComputerUseHost } from '@nexgile/shared/computer-use/types'
import type { ComputerUseDriver } from './driver'
import { DarwinComputerUseDriver } from './driver-darwin'
import { LinuxComputerUseDriver } from './driver-linux'
import { Win32ComputerUseDriver } from './driver-win32'
import { ElectronComputerUseHost } from './host'

function createDriver(platform: NodeJS.Platform): ComputerUseDriver | null {
  switch (platform) {
    case 'darwin': return new DarwinComputerUseDriver()
    case 'win32': return new Win32ComputerUseDriver()
    case 'linux': return new LinuxComputerUseDriver()
    default: return null
  }
}

/** The host for this platform, or null where computer use is not supported. */
export function createComputerUseHost(
  platform: NodeJS.Platform = process.platform,
  options: { beforeCapture?: () => Promise<void> } = {},
): ComputerUseHost | null {
  const driver = createDriver(platform)
  return driver ? new ElectronComputerUseHost({ driver, platform, beforeCapture: options.beforeCapture }) : null
}
