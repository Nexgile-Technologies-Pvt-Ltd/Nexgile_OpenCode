/**
 * The contract every `KeyProvider` passes (PLT-20 step 3): wrap and unwrap, the associated data bound, a changed
 * ciphertext or another key's refused, an unknown key id refused without a call to the key service, a rotation (a new
 * current key, the old one still unwrapping), many calls at once, and no key, value or ciphertext in any error.
 *
 * `test/kms-providers.test.ts` runs it for `local` and for `gcp-kms`, `azure-key-vault` and `oci-vault` against
 * stand-ins of their APIs (`test/helpers/kms-standins.ts`); `test/aws-kms.integration.ts` for `aws-kms` against
 * LocalStack's KMS (CI's stack job); OPS-17's conformance runs against each cloud's own service
 * (`scripts/ci/cloud-conformance.ts`, suite `keys`).
 */
import { describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { probeKeyProvider } from './kms-providers.ts'
import { isKeyUnavailable, type KeyProvider, type KeyUnavailableReason, type WrappedKey } from './provider.ts'

export interface KeyContractTarget {
  /** Key A is current; nothing else is known. */
  a: KeyProvider
  /** Key B is current and key A is a previous key (what a rotation runs with). */
  rotated: KeyProvider
  /** A key id in the provider's own form that neither provider knows. */
  unknownKekId: string
  /** Calls the key service has received so far (a stand-in's count), to show a refusal made none. */
  serviceCalls?: () => number
}

/** The texts a secret may appear as in a message: hex, base64 and base64url. */
export function secretForms(bytes: Uint8Array): string[] {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return [b.toString('hex'), b.toString('base64').replace(/=+$/, ''), b.toString('base64url')].filter((s) => s.length >= 8)
}

/** Everything an error carries that could be logged. */
export function errorText(err: unknown): string {
  const e = err as Error & Record<string, unknown>
  let json = ''
  try {
    json = JSON.stringify(e)
  } catch {
    json = ''
  }
  return `${String(e?.name)} ${String(e?.message)} ${json} ${String(e?.stack ?? '')}`
}

async function failureOf(p: Promise<unknown>): Promise<{ reason: KeyUnavailableReason | 'none'; text: string }> {
  try {
    await p
  } catch (err) {
    if (!isKeyUnavailable(err)) throw err
    return { reason: err.reason, text: errorText(err) }
  }
  return { reason: 'none', text: '' }
}

const dek = (n = 32) => new Uint8Array(randomBytes(n))
const flipAt = (bytes: Uint8Array, at: number) => {
  const c = new Uint8Array(bytes)
  c[at] = (c[at] as number) ^ 0x5a
  return c
}

export function keyProviderContract(name: string, target: () => Promise<KeyContractTarget> | KeyContractTarget, options: { timeoutMs?: number } = {}): void {
  const timeout = options.timeoutMs ?? 30_000
  describe(`KeyProvider contract: ${name}`, () => {
    test(
      'wraps under the current key and unwraps with the same associated data',
      async () => {
        const { a } = await target()
        const key = dek()
        const wrapped = await a.wrap(key, 'org-key:contract:1')
        expect(wrapped.kekId).toBe(a.currentKekId())
        expect(a.knows(wrapped.kekId)).toBe(true)
        expect(a.kekIds()[0]).toBe(a.currentKekId())
        expect(wrapped.ciphertext.length).toBeGreaterThan(0)
        expect(wrapped.ciphertext.length + wrapped.iv.length + wrapped.tag.length).toBeLessThanOrEqual(4096)
        expect(Buffer.from(wrapped.ciphertext).includes(Buffer.from(key))).toBe(false)
        expect(Buffer.from(await a.unwrap(wrapped, 'org-key:contract:1')).equals(Buffer.from(key))).toBe(true)
      },
      timeout,
    )

    test(
      'wraps a signing key (Ed25519 PKCS#8, 48 bytes) and keys of 1 and 1,024 bytes',
      async () => {
        const { a } = await target()
        for (const size of [48, 1, 1024]) {
          const key = dek(size)
          const wrapped = await a.wrap(key, `signing-key:contract-${size}`)
          expect(wrapped.ciphertext.length + wrapped.iv.length + wrapped.tag.length).toBeLessThanOrEqual(4096)
          expect(Buffer.from(await a.unwrap(wrapped, `signing-key:contract-${size}`)).equals(Buffer.from(key))).toBe(true)
        }
      },
      timeout,
    )

    test(
      'two wraps of the same key differ',
      async () => {
        const { a } = await target()
        const key = dek()
        const one = await a.wrap(key, 'org-key:twice:1')
        const two = await a.wrap(key, 'org-key:twice:1')
        expect(Buffer.from(one.ciphertext).equals(Buffer.from(two.ciphertext)) && Buffer.from(one.iv).equals(Buffer.from(two.iv))).toBe(false)
      },
      timeout,
    )

    test(
      'other associated data fails with decrypt_failed, naming no key, value or ciphertext',
      async () => {
        const { a } = await target()
        const key = dek()
        const wrapped = await a.wrap(key, 'org-key:aad:1')
        for (const other of ['org-key:aad:2', 'org-key:other:1', 'signing-key:aad', '']) {
          const f = await failureOf(a.unwrap(wrapped, other))
          expect(f.reason).toBe('decrypt_failed')
          for (const form of [...secretForms(key), ...secretForms(wrapped.ciphertext)]) expect(f.text).not.toContain(form)
        }
      },
      timeout,
    )

    test(
      'a changed or cut ciphertext, IV or tag fails with decrypt_failed',
      async () => {
        const { a } = await target()
        const key = dek()
        const aad = 'org-key:changed:1'
        const w = await a.wrap(key, aad)
        const cases: WrappedKey[] = [
          { ...w, ciphertext: flipAt(w.ciphertext, w.ciphertext.length - 5) },
          { ...w, ciphertext: w.ciphertext.subarray(0, w.ciphertext.length - 1) },
          { ...w, ciphertext: new Uint8Array(0) },
        ]
        if (w.iv.length > 0) cases.push({ ...w, iv: flipAt(w.iv, 0) }, { ...w, tag: flipAt(w.tag, w.tag.length - 1) })
        else cases.push({ ...w, iv: dek(12) })
        for (const changed of cases) {
          const f = await failureOf(a.unwrap(changed, aad))
          expect(f.reason).toBe('decrypt_failed')
          for (const form of secretForms(key)) expect(f.text).not.toContain(form)
        }
        // The original still opens: nothing was changed in place.
        expect(Buffer.from(await a.unwrap(w, aad)).equals(Buffer.from(key))).toBe(true)
      },
      timeout,
    )

    test(
      'an unknown key id fails with unknown_key, naming the id, without calling the key service',
      async () => {
        const t = await target()
        const w = await t.a.wrap(dek(), 'org-key:unknown:1')
        expect(t.a.knows(t.unknownKekId)).toBe(false)
        expect(t.rotated.knows(t.unknownKekId)).toBe(false)
        const before = t.serviceCalls?.()
        const f = await failureOf(t.rotated.unwrap({ ...w, kekId: t.unknownKekId }, 'org-key:unknown:1'))
        expect(f.reason).toBe('unknown_key')
        expect(f.text).toContain(t.unknownKekId)
        if (before !== undefined) expect(t.serviceCalls?.()).toBe(before)
      },
      timeout,
    )

    test(
      "a key wrapped under key A but labelled key B is refused (decrypt_failed): the service checks whose it is",
      async () => {
        const t = await target()
        const key = dek()
        const w = await t.a.wrap(key, 'org-key:relabel:1')
        const f = await failureOf(t.rotated.unwrap({ ...w, kekId: t.rotated.currentKekId() }, 'org-key:relabel:1'))
        expect(f.reason).toBe('decrypt_failed')
        for (const form of secretForms(key)) expect(f.text).not.toContain(form)
      },
      timeout,
    )

    test(
      'rotation: the rotated provider unwraps what key A wrapped and wraps under key B, which key A cannot open',
      async () => {
        const { a, rotated } = await target()
        expect(rotated.currentKekId()).not.toBe(a.currentKekId())
        expect(rotated.knows(a.currentKekId())).toBe(true)
        expect(rotated.knows(rotated.currentKekId())).toBe(true)
        expect(rotated.kekIds()).toEqual(expect.arrayContaining([rotated.currentKekId(), a.currentKekId()]))
        expect(rotated.kekIds()[0]).toBe(rotated.currentKekId())
        const key = dek()
        const old = await a.wrap(key, 'org-key:rotate:1')
        expect(Buffer.from(await rotated.unwrap(old, 'org-key:rotate:1')).equals(Buffer.from(key))).toBe(true)
        // re-wrap, as rotate-master does
        const fresh = await rotated.wrap(await rotated.unwrap(old, 'org-key:rotate:1'), 'org-key:rotate:1')
        expect(fresh.kekId).toBe(rotated.currentKekId())
        expect(Buffer.from(await rotated.unwrap(fresh, 'org-key:rotate:1')).equals(Buffer.from(key))).toBe(true)
        expect((await failureOf(a.unwrap(fresh, 'org-key:rotate:1'))).reason).toBe('unknown_key')
      },
      timeout,
    )

    test(
      'fifty wraps and unwraps at once',
      async () => {
        const { rotated } = await target()
        const keys = Array.from({ length: 50 }, () => dek())
        const wrapped = await Promise.all(keys.map((k, i) => rotated.wrap(k, `org-key:many:${i}`)))
        const back = await Promise.all(wrapped.map((w, i) => rotated.unwrap(w, `org-key:many:${i}`)))
        back.forEach((b, i) => expect(Buffer.from(b).equals(Buffer.from(keys[i] as Uint8Array))).toBe(true))
      },
      timeout,
    )

    test(
      "startup's probe wraps and unwraps with the current key",
      async () => {
        const { a, rotated } = await target()
        expect(await probeKeyProvider(a)).toBeGreaterThanOrEqual(0)
        expect(await probeKeyProvider(rotated)).toBeGreaterThanOrEqual(0)
      },
      timeout,
    )
  })
}
