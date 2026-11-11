/**
 * The Office bridge's certificates: a local certificate authority (10 years) the user trusts
 * once, and a localhost certificate it signs (1 year, renewed 30 days before it expires).
 * Stored under <config>/office-addins/ with the private keys readable by the user only.
 */

import { X509Certificate, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCertificateDer, derToPem, newRsaKeyPair } from './x509'

export const CA_COMMON_NAME = 'Nexgile Code Office Add-ins CA'
const ORGANIZATION = 'Nexgile Code'
const DAY = 24 * 60 * 60 * 1000
const CA_LIFETIME = 3650 * DAY
const LEAF_LIFETIME = 365 * DAY
const RENEW_BEFORE = 30 * DAY

export interface OfficeCertificates {
  caPath: string
  caPem: string
  certPem: string
  keyPem: string
  /** SHA-256 of the CA, "AB:CD:…" */
  caFingerprint: string
  /** Expiry of the localhost certificate (epoch ms) */
  expiresAt: number
}

function writePrivate(path: string, pem: string): void {
  writeFileSync(path, pem, { mode: 0o600 })
  try { chmodSync(path, 0o600) } catch { /* Windows */ }
}

function keyPem(key: KeyObject): string {
  return key.export({ type: 'pkcs8', format: 'pem' }) as string
}

function readCa(dir: string, now: Date): { cert: X509Certificate; key: KeyObject; pem: string } | null {
  const certPath = join(dir, 'ca.pem')
  const keyPath = join(dir, 'ca-key.pem')
  if (!existsSync(certPath) || !existsSync(keyPath)) return null
  try {
    const pem = readFileSync(certPath, 'utf8')
    const cert = new X509Certificate(pem)
    const key = createPrivateKey(readFileSync(keyPath, 'utf8'))
    // The key must belong to the certificate, and the CA must have years left.
    if (!cert.checkPrivateKey(key)) return null
    if (new Date(cert.validTo).getTime() - now.getTime() < LEAF_LIFETIME + RENEW_BEFORE) return null
    return { cert, key, pem }
  } catch {
    return null
  }
}

function readLeaf(dir: string, ca: X509Certificate, now: Date): { pem: string; keyPem: string; expiresAt: number } | null {
  const certPath = join(dir, 'localhost.pem')
  const keyPath = join(dir, 'localhost-key.pem')
  if (!existsSync(certPath) || !existsSync(keyPath)) return null
  try {
    const pem = readFileSync(certPath, 'utf8')
    const key = readFileSync(keyPath, 'utf8')
    const cert = new X509Certificate(pem)
    const expiresAt = new Date(cert.validTo).getTime()
    if (expiresAt - now.getTime() < RENEW_BEFORE) return null
    if (!cert.verify(ca.publicKey) || !cert.checkPrivateKey(createPrivateKey(key))) return null
    if (!cert.checkHost('localhost')) return null
    return { pem, keyPem: key, expiresAt }
  } catch {
    return null
  }
}

/** Loads the certificates, creating or renewing what is missing, invalid or close to expiry. */
export function ensureOfficeCertificates(dir: string, now = new Date()): OfficeCertificates & { created: { ca: boolean; leaf: boolean } } {
  mkdirSync(dir, { recursive: true })
  let ca = readCa(dir, now)
  let caCreated = false
  if (!ca) {
    const pair = newRsaKeyPair()
    const der = createCertificateDer({
      commonName: CA_COMMON_NAME,
      organization: ORGANIZATION,
      publicKey: pair.publicKey,
      signingKey: pair.privateKey,
      notBefore: new Date(now.getTime() - DAY),
      notAfter: new Date(now.getTime() + CA_LIFETIME),
      isCa: true,
    })
    const pem = derToPem(der)
    writeFileSync(join(dir, 'ca.pem'), pem)
    writePrivate(join(dir, 'ca-key.pem'), keyPem(pair.privateKey))
    ca = { cert: new X509Certificate(pem), key: pair.privateKey, pem }
    caCreated = true
  }

  let leaf = caCreated ? null : readLeaf(dir, ca.cert, now)
  const leafCreated = !leaf
  if (!leaf) {
    const pair = newRsaKeyPair()
    const expiresAt = now.getTime() + LEAF_LIFETIME
    const der = createCertificateDer({
      commonName: 'localhost',
      organization: ORGANIZATION,
      publicKey: pair.publicKey,
      signingKey: ca.key,
      issuer: { commonName: CA_COMMON_NAME, organization: ORGANIZATION, publicKey: createPublicKey(ca.key) },
      notBefore: new Date(now.getTime() - DAY),
      notAfter: new Date(expiresAt),
      isCa: false,
      dnsNames: ['localhost'],
      ipAddresses: ['127.0.0.1', '::1'],
    })
    const pem = derToPem(der)
    const key = keyPem(pair.privateKey)
    writeFileSync(join(dir, 'localhost.pem'), pem)
    writePrivate(join(dir, 'localhost-key.pem'), key)
    leaf = { pem, keyPem: key, expiresAt: new Date(new X509Certificate(pem).validTo).getTime() }
  }

  return {
    caPath: join(dir, 'ca.pem'),
    caPem: ca.pem,
    certPem: leaf.pem,
    keyPem: leaf.keyPem,
    caFingerprint: ca.cert.fingerprint256,
    expiresAt: leaf.expiresAt,
    created: { ca: caCreated, leaf: leafCreated },
  }
}
