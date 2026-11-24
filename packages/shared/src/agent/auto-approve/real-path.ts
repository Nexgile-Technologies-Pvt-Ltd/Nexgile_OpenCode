import * as fs from 'fs';

/**
 * `fs.realpathSync.native(filePath)`, or `undefined` when it cannot be told
 * (the path does not exist, or cannot be resolved), as the readers it serves
 * treat a throw. The native spelling also expands a Windows 8.3 short name.
 *
 * The source resolved through the place a read tool pinned while its card was
 * decided (`realpathNativePinned`): a read resolved its path once, as it
 * started, and every check of that read answered that place, so a command the
 * agent started in the background could not re-point a link between the check
 * and the read. Nothing pins a place here, and with no pin in scope the source
 * answered exactly this.
 */
export function realpathNative(filePath: string): string | undefined {
  try {
    const real: unknown = fs.realpathSync.native(filePath);
    return typeof real === 'string' ? real : undefined;
  } catch {
    return undefined;
  }
}
