/** Whoever looks for viruses: a program of the company, over the protocol of ClamAV or over ICAP. */
import { Clamd } from './clamd.ts'
import { Icap } from './icap.ts'
import { PATIENCE } from './line.ts'
import type { VirusScanner } from './types.ts'

export { Clamd } from './clamd.ts'
export { Icap } from './icap.ts'
export { PATIENCE, type Patience } from './line.ts'
export { type Finding, type ScannedFile, ScannerAway, type VirusScanner } from './types.ts'

/** What is wrong with the address of a program, or null. */
export function scannerAddressProblem(kind: 'clamd' | 'icap', address: string): string | null {
  const url = URL.parse(address)
  if (kind === 'clamd') {
    if (url?.protocol === 'unix:' && url.pathname.length > 1 && url.host === '') return null
    return url?.protocol === 'tcp:' && url.hostname !== '' && url.port !== '' && /^\/?$/.test(url.pathname) ? null : 'is not an address such as tcp://clamav.example.com:3310 or unix:///run/clamav/clamd.ctl'
  }
  return url && ['icap:', 'icaps:'].includes(url.protocol) && url.hostname !== '' && url.username === '' && url.pathname.length > 1 ? null : 'is not an address such as icap://scan.example.com:1344/avscan'
}

/** `name`: what people read as its name. */
export function scannerAt(kind: 'clamd' | 'icap', address: string, name?: string): VirusScanner {
  if (kind === 'icap') return new Icap(address, PATIENCE, name)
  const url = new URL(address)
  return new Clamd(url.protocol === 'unix:' ? { path: decodeURIComponent(url.pathname) } : { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port) }, PATIENCE, name)
}
