/** Windows starts no process without these, whatever its parent says. None of them is a secret of a program. */
const OF_WINDOWS = new Set(['HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'PATH', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'USERDOMAIN', 'USERNAME', 'USERPROFILE', 'WINDIR'])

/** The variables that a process has from its parent. */
export const given = (names: readonly string[]): string[] => (process.platform === 'win32' ? names.filter((name) => !OF_WINDOWS.has(name.toUpperCase())) : [...names])
