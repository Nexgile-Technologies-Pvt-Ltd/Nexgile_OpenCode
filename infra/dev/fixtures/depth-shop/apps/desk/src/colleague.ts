import { createHmac, timingSafeEqual } from 'node:crypto'
import { Refused, wrongInput } from '../../../packages/common/src/refused.ts'
import { setting } from '../../../packages/common/src/settings.ts'
import { cookie, cookiesOf } from '../../../packages/pages/src/forms.ts'

const COOKIE = 'colleague'

const signed = (name: string, code: string): string => createHmac('sha256', code).update(name).digest('base64url')

function same(a: string, b: string): boolean {
  const [one, other] = [Buffer.from(a), Buffer.from(b)]
  return one.length === other.length && timingSafeEqual(one, other)
}

/** Everybody at the desk knows the code of the desk, and says who they are. */
export function signedInCookie(name: string, code: string): string {
  if (!name.trim()) throw wrongInput('Please enter your name.')
  if (!same(code, setting('DESK_CODE'))) throw new Refused('wrong_code', 'This is not the code of the desk.', 401)
  const encoded = encodeURIComponent(name.trim())
  return cookie(COOKIE, `${encoded}.${signed(encoded, code)}`, 1)
}

export function colleagueOf(request: Request): string | null {
  const value = cookiesOf(request)[COOKIE] ?? ''
  const [name, sign] = [value.slice(0, value.lastIndexOf('.')), value.slice(value.lastIndexOf('.') + 1)]
  return name && sign && same(sign, signed(name, setting('DESK_CODE'))) ? decodeURIComponent(name) : null
}
