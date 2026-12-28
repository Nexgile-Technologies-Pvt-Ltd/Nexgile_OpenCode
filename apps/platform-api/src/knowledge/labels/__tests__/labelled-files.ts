/** Made-up Office files, emails and PDFs with a Microsoft sensitivity label inside (SRC-15), as Office, Outlook and Acrobat write it. */
import { strToU8, unzipSync, zipSync } from 'fflate'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'

export const TENANT = '0f1d2c3b-4a59-4687-8a9b-acbdcedf0a1b'
/** A label's id, made up from one number. */
export const labelId = (n: number) => `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`

export interface Said {
  id: string
  name?: string
  enabled?: string
}

/** The properties of the older form, one label after the other. */
export const properties = (labels: readonly Said[]): Array<[string, string]> =>
  labels.flatMap(({ id, name, enabled = 'true' }) => [
    [`MSIP_Label_${id}_Enabled`, enabled] as [string, string],
    [`MSIP_Label_${id}_SetDate`, '2026-12-01T08:00:00Z'] as [string, string],
    ...(name === undefined ? [] : [[`MSIP_Label_${id}_Name`, name] as [string, string]]),
    [`MSIP_Label_${id}_SiteId`, TENANT] as [string, string],
  ])

const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')

export const customXml = (labels: readonly Said[], others: Array<[string, string]> = []) =>
  `<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">${[...others, ...properties(labels)]
    .map(([key, value], i) => `<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${i + 2}" name="${xml(key)}"><vt:lpwstr>${xml(value)}</vt:lpwstr></property>`)
    .join('')}</Properties>`

export const labelInfoXml = (labels: ReadonlyArray<{ id: string; enabled?: string; removed?: string }>) =>
  `<?xml version="1.0" encoding="UTF-8"?><clbl:labelList xmlns:clbl="http://schemas.microsoft.com/office/2020/mipLabelMetadata">${labels
    .map(({ id, enabled = '1', removed = '0' }) => `<clbl:label id="{${id}}" enabled="${enabled}" method="Standard" siteId="{${TENANT}}" contentBits="0" removed="${removed}"/>`)
    .join('')}</clbl:labelList>`

/** An Office file with these parts beside its own. */
export function withParts(bytes: Uint8Array, parts: Record<string, string>): Uint8Array {
  return zipSync({ ...unzipSync(bytes), ...Object.fromEntries(Object.entries(parts).map(([path, text]) => [path, strToU8(text)])) })
}

/** A Word file with one paragraph and a label, in both forms as Office writes them today. */
export const labelledWord = (text: string, label: Said): Uint8Array => withParts(wordFile({ body: p(text) }), { 'docMetadata/LabelInfo.xml': labelInfoXml([label]), 'docProps/custom.xml': customXml([label]) })
