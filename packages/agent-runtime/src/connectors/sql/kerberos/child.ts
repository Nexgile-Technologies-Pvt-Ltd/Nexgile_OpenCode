/**
 * Asks the Kerberos of this machine for a proof of its account to one service, and writes it to the standard output. It is a program of its own:
 * the library waits for the machine that gives the tickets, and nothing else could go on meanwhile. The library is MIT's, which every Linux has a
 * package for, with its settings (`/etc/krb5.conf`): https://web.mit.edu/kerberos/krb5-latest/doc/appdev/gssapi.html and RFC 2744 (read on 28 December 2026).
 *
 * `KRB5CCNAME` says where the ticket of the account is. With `KRB5_CLIENT_KTNAME` the library gets one by itself from a file of keys, and a new one before
 * it ends.
 */
import { dlopen, FFIType, ptr, toArrayBuffer, type Pointer } from 'bun:ffi'

export type KerberosSaid = { token: string } | { no: 'no_library' } | { no: 'refused'; major: number; minor: number }

const { ptr: P, u32, i32 } = FFIType
/** 1.2.840.113554.1.2.2, and with `.1` a name with its realm. */
const KERBEROS = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x12, 1, 2, 2]
const NAME_OF_KERBEROS = [...KERBEROS, 1]
/** The server proves itself too, and what is sent cannot be changed on the way: as Microsoft's own driver for Java asks for it. */
const MUTUAL = 2
const INTEGRITY = 32

/** What the library looks at has to stay where it is until the end. */
const held: unknown[] = []
/** A length and an address, as the library wants a text and a number of its registry. */
function described(bytes: Uint8Array): Pointer {
  const pair = new BigUint64Array([BigInt(bytes.length), BigInt(ptr(bytes))])
  held.push(bytes, pair)
  return ptr(pair)
}

function proofFor(service: string): KerberosSaid {
  let library
  try {
    library = dlopen('libgssapi_krb5.so.2', {
      gss_import_name: { args: [P, P, P, P], returns: u32 },
      gss_init_sec_context: { args: [P, P, P, P, P, u32, u32, P, P, P, P, P, P], returns: u32 },
      gss_release_buffer: { args: [P, P], returns: i32 },
    })
  } catch {
    return { no: 'no_library' }
  }
  const { gss_import_name: importName, gss_init_sec_context: begin } = library.symbols
  const minor = new Uint32Array(1)
  const [name, context, answer] = [new BigUint64Array(1), new BigUint64Array(1), new BigUint64Array(2)]
  const refused = (major: number): KerberosSaid => ({ no: 'refused', major, minor: minor[0]! | 0 })
  const named = importName(ptr(minor), described(new TextEncoder().encode(service)), described(new Uint8Array(NAME_OF_KERBEROS)), ptr(name))
  if (named !== 0) return refused(named)
  const major = begin(ptr(minor), null, ptr(context), Number(name[0]) as Pointer, described(new Uint8Array(KERBEROS)), MUTUAL | INTEGRITY, 0, null, null, null, ptr(answer), null, null)
  // the upper half says that something is wrong. 1: the server has the next word
  if (major >>> 16 !== 0 || answer[0] === 0n) return refused(major)
  return { token: Buffer.from(toArrayBuffer(Number(answer[1]) as Pointer, 0, Number(answer[0]))).toString('base64') }
}

process.stdout.write(JSON.stringify(proofFor(await Bun.stdin.text())))
