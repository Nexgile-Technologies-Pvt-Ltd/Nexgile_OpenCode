/** What a message names an organisation by, and how it is worded there: for an email (email/sender.ts) and for a message on a phone (push/sender.ts). */
import type { OrgTx } from '@nexgile/db'
import type { AppLanguageCode } from '@nexgile/platform-client'
import { knownLanguage } from '../languages/index.ts'
import type { EmailDetail } from './email/templates/layout.ts'

export interface OrgWords {
  name: string
  slug: string
  /** A person's personal space (ADR 0014): its messages say "your personal space", not its stored name. */
  personal: boolean
  detail: EmailDetail
  /** False where the organisation uses no AI: its messages offer no agent. */
  usesAi: boolean
  /** EVR-5: the language that it starts its people with. */
  language: AppLanguageCode | null
}

/** Null when the organisation is deleted, unless `deletedToo`. */
export async function orgWords(tx: OrgTx, deletedToo = false): Promise<OrgWords | null> {
  const [org] = await tx.named('notifications.org')<{ name: string; slug: string; personal: boolean; detail: string | null; language: string | null; uses_ai: boolean }>`
    select name, slug, personal, settings->'notifications'->>'emailDetail' as detail, settings->>'language' as language,
      not exists (select from org_ai_policies p where p.org_id = organizations.id and not p.uses_ai) as uses_ai
    from organizations where id = ${tx.orgId} and (deleted_at is null or ${deletedToo})`
  if (!org) return null
  return { name: org.name, slug: org.slug, personal: org.personal, detail: org.detail === 'minimal' ? 'minimal' : 'full', usesAi: org.uses_ai, language: knownLanguage(org.language) }
}
