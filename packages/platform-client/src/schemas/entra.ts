/**
 * What names an app of a customer's Microsoft Entra ID, and what it signs in with: asked for by the connections to
 * SharePoint (SRC-2) and to Azure DevOps (RPO-3).
 */
import { z } from 'zod'

export const ENTRA_LIMITS = {
  tenantChars: 253,
  secretChars: 2048,
  /** A certificate (with the ones that signed it) or a private key, PEM. */
  pemChars: 32_768,
} as const

/** The app's id in Entra ID. */
export const EntraClientId = z.guid()
/** The tenant's id, or one of its domain names. */
export const EntraTenant = z
  .string()
  .trim()
  .max(ENTRA_LIMITS.tenantChars)
  .regex(/^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i, 'a tenant id or a domain name')
export const EntraSecret = z.string().regex(/^[\x21-\x7e]+$/, 'printable characters without spaces').min(8).max(ENTRA_LIMITS.secretChars)
/** In bytes too: what a tool writes before the certificate (the name of its owner) is text of any language. */
export const EntraPem = z
  .string()
  .min(1)
  .max(ENTRA_LIMITS.pemChars)
  .refine((pem) => new TextEncoder().encode(pem).length <= ENTRA_LIMITS.pemChars, { message: `must be at most ${ENTRA_LIMITS.pemChars} bytes` })
