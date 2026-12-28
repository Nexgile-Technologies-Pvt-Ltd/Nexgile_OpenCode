/** Made-up emails as our mail service hands them in (SRC-13): `emlFile` with what mail servers write above it. */
import { emlFile, type MadeMessage } from '@nexgile/file-readers/testing/message-file'

export interface MadeResults {
  /** The domain of the envelope's sender, and what SPF says of it. */
  spf?: [result: string, domain: string]
  dkim?: Array<[result: string, domain: string]>
  dmarc?: [result: string, domain: string]
}

/** The field as Cloudflare writes it, with its comments and over several lines. */
export const resultsField = ({ spf, dkim = [], dmarc }: MadeResults, by = 'mx.cloudflare.net'): string =>
  [
    `Authentication-Results: ${by}`,
    ...dkim.map(([result, domain]) => `dkim=${result} header.d=${domain} header.s=sel1 header.b=AbCd12`),
    ...(dmarc ? [`dmarc=${dmarc[0]} header.from=${dmarc[1]} policy.dmarc=reject`] : []),
    `spf=none (${by}: no SPF records found for postmaster@out.${spf?.[1] ?? 'mail.test'}) smtp.helo=out.${spf?.[1] ?? 'mail.test'}`,
    ...(spf ? [`spf=${spf[0]} (${by}: domain of bounces@${spf[1]} designates 192.0.2.7 as permitted sender) smtp.mailfrom=bounces@${spf[1]}`] : []),
    'arc=none smtp.remote-ip=192.0.2.7',
  ].join(';\r\n\t')

/** `fields`: whole lines above the message's own header, the topmost first. */
export function mailFile(message: MadeMessage, fields: readonly string[]): Uint8Array {
  const own = emlFile(message)
  const above = new TextEncoder().encode(fields.map((f) => `${f}\r\n`).join(''))
  const out = new Uint8Array(above.byteLength + own.byteLength)
  out.set(above)
  out.set(own, above.byteLength)
  return out
}

/** Everything in order: SPF, DKIM and DMARC of the sender's own domain pass. */
export const goodResults = (domain: string): string => resultsField({ spf: ['pass', domain], dkim: [['pass', domain]], dmarc: ['pass', domain] })
export const signature = (domain: string, fields = 'from:to:cc:subject:date:message-id', more = ''): string => `DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=${domain}; s=sel1;\r\n\th=${fields};${more}\r\n\tbh=Zm9v; b=YmFy`
