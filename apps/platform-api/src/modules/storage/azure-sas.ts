/**
 * Azure Blob Storage user delegation SAS (PLT-19 step 3), for the `azure-blob` driver. The process holds no account
 * key (Entra Workload ID): it asks the service for a user delegation key (`Get User Delegation Key`, with its Entra
 * token) and signs each SAS with it, as Azure's own libraries do. The string to sign is the layout of service version
 * 2020-12-06 and later; the driver pins `sv` to `AZURE_STORAGE_VERSION`, so the layout stays the one written here.
 * `__tests__/azure-sas.test.ts` checks it; Azurite and the stand-in check the signatures it makes.
 */
import { createHmac } from 'node:crypto'

/** The REST version of every request and of every SAS (`x-ms-version`, `sv`). */
export const AZURE_STORAGE_VERSION = '2023-11-03'

/** The longest a SAS made by this driver lives: a user delegation key lives at most 7 days, and must outlive it. */
export const AZURE_SAS_MAX_SECONDS = 6 * 86_400

/** A user delegation key as `Get User Delegation Key` answers it (`value` is base64). */
export interface UserDelegationKey {
  signedOid: string
  signedTid: string
  signedStart: string
  signedExpiry: string
  signedService: string
  signedVersion: string
  value: string
}

export interface SasRequest {
  /** The storage account's name (the canonical resource is `/blob/<account>/<container>/<blob>`). */
  account: string
  container: string
  blob: string
  /** `r` read; `cw` create and write. */
  permissions: string
  expiry: Date
  key: UserDelegationKey
  /** `https` when the URL is https (the service then refuses the SAS over http). */
  protocol?: 'https'
  /** A version of the blob (`sr=bv`): the URL carries `versionid=<id>`, and the id is signed. */
  versionId?: string
  /** Answer headers the SAS sets (`rscd`, `rsct`). */
  contentDisposition?: string
  contentType?: string
}

/** `2026-12-03T10:00:00Z`: the time format of a SAS (no fractions). */
export function sasTime(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** The string the user delegation key signs, and the SAS query parameters in order (without `sig`). */
export function userDelegationSasParts(r: SasRequest): { stringToSign: string; params: Array<[string, string]> } {
  const se = sasTime(r.expiry)
  const sr = r.versionId ? 'bv' : 'b'
  const resource = `/blob/${r.account}/${r.container}/${r.blob}`
  const k = r.key
  const stringToSign = [
    r.permissions,
    '', // st: none, so a clock behind the service's does not refuse a fresh SAS
    se,
    resource,
    k.signedOid,
    k.signedTid,
    k.signedStart,
    k.signedExpiry,
    k.signedService,
    k.signedVersion,
    '', // saoid
    '', // suoid
    '', // scid
    '', // sip
    r.protocol ?? '',
    AZURE_STORAGE_VERSION,
    sr,
    r.versionId ?? '', // the signed snapshot time slot holds the version id of `sr=bv`
    '', // ses
    '', // rscc
    r.contentDisposition ?? '',
    '', // rsce
    '', // rscl
    r.contentType ?? '',
  ].join('\n')
  const params: Array<[string, string]> = [
    ['sv', AZURE_STORAGE_VERSION],
    ...(r.protocol ? ([['spr', r.protocol]] as Array<[string, string]>) : []),
    ['se', se],
    ['sr', sr],
    ['sp', r.permissions],
    ['skoid', k.signedOid],
    ['sktid', k.signedTid],
    ['skt', k.signedStart],
    ['ske', k.signedExpiry],
    ['sks', k.signedService],
    ['skv', k.signedVersion],
    ...(r.contentDisposition !== undefined ? ([['rscd', r.contentDisposition]] as Array<[string, string]>) : []),
    ...(r.contentType !== undefined ? ([['rsct', r.contentType]] as Array<[string, string]>) : []),
  ]
  return { stringToSign, params }
}

/** The SAS query string (`versionid=…&sv=…&sig=…`), every value percent-encoded. */
export function userDelegationSas(r: SasRequest): string {
  const { stringToSign, params } = userDelegationSasParts(r)
  const sig = createHmac('sha256', Buffer.from(r.key.value, 'base64')).update(stringToSign, 'utf8').digest('base64')
  const all: Array<[string, string]> = [...(r.versionId ? ([['versionid', r.versionId]] as Array<[string, string]>) : []), ...params, ['sig', sig]]
  return all.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')
}

/** The fields of a `UserDelegationKey` answer; null when one is missing. */
export function parseUserDelegationKey(xml: string): UserDelegationKey | null {
  const tag = (t: string) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(xml)?.[1]
  const key = {
    signedOid: tag('SignedOid'),
    signedTid: tag('SignedTid'),
    signedStart: tag('SignedStart'),
    signedExpiry: tag('SignedExpiry'),
    signedService: tag('SignedService'),
    signedVersion: tag('SignedVersion'),
    value: tag('Value'),
  }
  return Object.values(key).every((v) => typeof v === 'string' && v !== '') ? (key as UserDelegationKey) : null
}
