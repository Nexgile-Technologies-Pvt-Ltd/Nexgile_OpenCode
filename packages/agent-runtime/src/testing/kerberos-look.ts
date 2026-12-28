/** The other half of `connectors/sql/kerberos/child.ts`, for tests: looks at a proof as the service does, with its file of keys (`KRB5_KTNAME`), and gives the proof of the service. */
import { dlopen, FFIType, ptr, toArrayBuffer, type Pointer } from 'bun:ffi'

const { ptr: P, u32 } = FFIType
const { gss_accept_sec_context: accept, gss_display_name: nameOf } = dlopen('libgssapi_krb5.so.2', {
  gss_accept_sec_context: { args: [P, P, P, P, P, P, P, P, P, P, P], returns: u32 },
  gss_display_name: { args: [P, P, P, P], returns: u32 },
}).symbols
const proof = new Uint8Array(await Bun.stdin.arrayBuffer())
const [given, minor, context, who, answer, said] = [new BigUint64Array([BigInt(proof.length), BigInt(ptr(proof))]), new Uint32Array(1), new BigUint64Array(1), new BigUint64Array(1), new BigUint64Array(2), new BigUint64Array(2)]
const textIn = (one: BigUint64Array) => Buffer.from(toArrayBuffer(Number(one[1]) as Pointer, 0, Number(one[0])))
const major = accept(ptr(minor), ptr(context), null, ptr(given), null, ptr(who), null, ptr(answer), null, null, null)
if (major !== 0) process.stdout.write(JSON.stringify({ no: minor[0]! | 0 }))
else {
  nameOf(ptr(minor), Number(who[0]) as Pointer, ptr(said), null)
  process.stdout.write(JSON.stringify({ who: textIn(said).toString('utf8'), answer: textIn(answer).toString('base64') }))
}
