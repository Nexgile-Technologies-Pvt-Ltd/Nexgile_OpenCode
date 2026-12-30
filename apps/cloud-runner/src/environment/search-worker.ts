#!/usr/bin/env bun
/**
 * The process of the secret search (`secret-search.ts`): reads a `SearchRequest` as JSON from its standard input, so that no
 * secret stands in a list of processes, and prints a `SearchResult`. It runs in a sandbox without a network.
 */
import { dlopen, FFIType, ptr } from 'bun:ffi'
import { SecretSearch, type SearchRequest } from './secret-search.ts'

/** The values of a file's attributes (`setfattr`), which no function of Node.js or Bun reads. */
function xattrReader(): (path: string) => Uint8Array[] {
  if (process.platform !== 'linux') return () => []
  try {
    const { symbols } = dlopen('libc.so.6', {
      llistxattr: { args: [FFIType.ptr, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
      lgetxattr: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
    })
    const names = Buffer.alloc(65_536)
    const value = Buffer.alloc(65_536)
    return (path) => {
      const at = Buffer.from(`${path}\0`)
      const n = Number(symbols.llistxattr(ptr(at), ptr(names), names.length))
      if (n <= 0) return []
      const out: Uint8Array[] = [Buffer.from(names.subarray(0, n))]
      for (const name of names.toString('utf8', 0, n).split('\0').filter(Boolean)) {
        const size = Number(symbols.lgetxattr(ptr(at), ptr(Buffer.from(`${name}\0`)), ptr(value), value.length))
        if (size > 0) out.push(Buffer.from(value.subarray(0, size)))
      }
      return out
    }
  } catch {
    return () => []
  }
}

const request = JSON.parse(await Bun.stdin.text()) as SearchRequest
const result = await new SecretSearch(request, xattrReader()).run()
process.stdout.write(JSON.stringify(result))
