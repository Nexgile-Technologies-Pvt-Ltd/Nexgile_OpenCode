/**
 * SRC-10 (#913): the access list of a file, as bytes (descriptor.ts reads them).
 *
 * - On Windows `GetFileSecurityW` gives it, for a file here or on a share.
 * - On Linux the share is mounted (`mount -t cifs`), and the kernel shows the list as the extended attribute `system.cifs_acl`.
 *
 * Both are calls of the system's own library: no program is started, and no text is put together from a path.
 */
import { dlopen, ptr } from 'bun:ffi'

/** Null: the file has no list, or not for us. Throws when the file is not there. */
export type ReadList = (path: string) => Uint8Array | null

/** Windows keeps at most 64 KB. */
const LIST_MAX = 65_536 + 1024
const DACL_SECURITY_INFORMATION = 0x0000_0004

export function listReader(attribute = 'system.cifs_acl'): ReadList {
  return process.platform === 'win32' ? windowsLists() : attributeLists(attribute)
}

function attributeLists(attribute: string): ReadList {
  const { symbols } = dlopen(process.platform === 'darwin' ? 'libSystem.B.dylib' : 'libc.so.6', { getxattr: { args: ['ptr', 'ptr', 'ptr', 'u64'], returns: 'i64' } })
  const name = Buffer.from(`${attribute}\0`)
  return (path) => {
    const into = new Uint8Array(LIST_MAX)
    const size = Number(symbols.getxattr(ptr(Buffer.from(`${path}\0`)), ptr(name), ptr(into), BigInt(into.length)))
    return size > 0 ? into.slice(0, size) : null
  }
}

function windowsLists(): ReadList {
  const { symbols } = dlopen('advapi32.dll', { GetFileSecurityW: { args: ['ptr', 'u32', 'ptr', 'u32', 'ptr'], returns: 'i32' } })
  return (path) => {
    const into = new Uint8Array(LIST_MAX)
    const needed = new Uint32Array(1)
    const ok = symbols.GetFileSecurityW(ptr(Buffer.from(`${path}\0`, 'utf16le')), DACL_SECURITY_INFORMATION, ptr(into), into.length, ptr(needed))
    return ok ? into.slice(0, needed[0] || into.length) : null
  }
}
