/** What stands behind the "#" in the address of the page for somebody outside the company: `<invitation>.<number>.<secret>`. */
import type { Answer } from '../api/client.ts'

export type Door = Answer<'outside_page.look'>
export type AskedPage = Answer<'outside_page.get'>
export type Standing = Door['standing']

export interface AnswerLink {
  invitation: string
  number: number
  secret: string
}

/** A mail program can take a sign after the link into it. Null: a part of the link is missing. */
export function linkIn(text: string): AnswerLink | null {
  const [, invitation, number, secret] = /^([\w-]{1,100})\.(\d{1,9})\.([\w-]{1,200})(?:[^\w-].*)?$/s.exec(text) ?? []
  return invitation && secret && Number(number) > 0 ? { invitation, number: Number(number), secret } : null
}
