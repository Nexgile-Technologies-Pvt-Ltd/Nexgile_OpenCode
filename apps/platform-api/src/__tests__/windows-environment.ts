/**
 * Variables Windows (libuv) gives every process it starts, whatever environment it was given; on Windows on Arm the
 * processor's architecture too (GitHub's windows-11-arm, run 48791924061). None of them is a setting of the service.
 */
const ADDED = /^(HOMEDRIVE|HOMEPATH|LOGONSERVER|PROCESSOR_ARCHITECTURE|SYSTEMDRIVE|SYSTEMROOT|TEMP|USERDOMAIN|USERNAME|USERPROFILE|WINDIR)$/i

export const addedByWindows = (name: string): boolean => process.platform === 'win32' && ADDED.test(name)
