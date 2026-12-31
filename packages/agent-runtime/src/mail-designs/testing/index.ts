/** Designs for emails, signed with keys that are made for a test (STP-3). */
import { type DesignVersion, type MailDesign, prepareDesign, readDesignFile, signedDesign } from '@nexgile/agent-spec/mail-designs'
import type { Signer } from '@nexgile/agent-spec/release'
import type { StudioLinkMailDesign } from '@nexgile/agent-spec/studio-link'
import { MailDesigns, type MailDesignsOptions } from '../index.ts'

/** One green point. */
const POINT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPpfDwAECQHfYyI2ZQAAAABJRU5ErkJggg=='
export const FRONT = 'https://www.northwind.test/suppliers/answer'
export const GREEN: MailDesign = {
  colours: { header: '#0b3d2e', button: '#1f7a4d' },
  logo: { type: 'image/png', data: POINT, alt: 'Northwind', width: 40 },
  texts: { en: { header: 'Northwind Purchasing', footer: 'Northwind Ltd, 1 Harbour Road' }, de: { header: 'Northwind Einkauf', footer: 'Northwind GmbH, Hafenstraße 1' } },
  front: FRONT,
}
/** Without a logo and a page in front. */
export const RED: MailDesign = { colours: { header: '#7a1f1f', button: '#7a1f1f' }, texts: { en: { header: 'Northwind Claims', footer: 'Northwind Ltd' } } }

/** The signed file of a version, as Studio hands it to a Runtime. */
export async function designFile(by: Signer, id: string, number: number, design: MailDesign = GREEN, more: Partial<DesignVersion> = {}): Promise<Uint8Array> {
  const prepared = prepareDesign({ organization: { id: 'org-northwind', name: 'Northwind' }, id, title: `Title of ${id}`, number, time: '2027-01-01T00:00:00Z', by: 'person:olivia@northwind.test', design, ...more })
  if (!prepared.ok) throw new Error(prepared.message)
  return (await signedDesign(prepared.file, { public_key: by.public_key, signature: await by.sign(prepared.to_sign) }))!
}
/** How Studio names it in the news. */
export async function designNews(file: Uint8Array): Promise<StudioLinkMailDesign> {
  const { id, title, number, digest } = (await readDesignFile(file))!
  return { id, title, number, digest }
}

/** `warned`: what the program has said about designs that it does not use. */
export function mailDesigns(options: Omit<MailDesignsOptions, 'log'>): { designs: MailDesigns; warned: Array<Record<string, unknown>> } {
  const warned: Array<Record<string, unknown>> = []
  return { designs: new MailDesigns({ ...options, log: { info() {}, warn: (event, details) => void warned.push({ event, ...details }) } }), warned }
}
