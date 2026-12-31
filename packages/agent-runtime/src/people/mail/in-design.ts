/** An email in the design of the organisation (STP-3), with its pictures inside: nothing in it is loaded from anywhere. */
import { designedMail, type DesignedWords } from '@nexgile/agent-spec/mail-designs'
import type { DesignInUse } from '../../mail-designs/index.ts'
import type { Mail } from './mailer.ts'

/** What a mail has beside its plain text. Nothing without a design: then it stays as it was. `text`: the plain text, for the size of the whole. */
export function inDesign(used: Pick<DesignInUse, 'design'> | null, words: DesignedWords, text: string, id: string): Pick<Mail, 'html' | 'pictures'> {
  if (used === null) return {}
  // the id of a picture is one of this email alone, as mail programs want it
  const cidOf = (name: string): string => `${name}.${id}@design`
  const { html, pictures } = designedMail(used.design, words, text, cidOf)
  return { html, pictures: pictures.map(({ name, type, data }) => ({ cid: cidOf(name), name: `${name}.${ENDS[type]}`, type, data })) }
}
const ENDS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' } as const
