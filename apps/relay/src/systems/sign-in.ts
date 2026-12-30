/** MCH-12 (#2337): what the relay signs in to a web system with, as a header. It is read for each request, so a new password works without a restart. */
import { secretOf } from '../config.ts'
import type { System } from './config.ts'

function oneLine(value: string): string {
  // oxlint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error('What the file names to sign in with has more than one line.')
  return value
}

export function signInOf({ signIn }: Pick<System, 'signIn'>): [name: string, value: string] | null {
  if (!signIn) return null
  if ('token' in signIn) return ['Authorization', `Bearer ${oneLine(secretOf(signIn.token))}`]
  if ('header' in signIn) return [signIn.header, oneLine(secretOf(signIn.value))]
  return ['Authorization', `Basic ${Buffer.from(`${signIn.user}:${oneLine(secretOf(signIn.password))}`).toString('base64')}`]
}
