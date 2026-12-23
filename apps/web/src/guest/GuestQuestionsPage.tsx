/**
 * The questions a guest was asked, `/shared/:orgSlug/questions/:setId` (SCP-6 with SGN-2): the same sheet as for members.
 * It says nothing of the project but what the sender wrote for them; who else knows an answer they give by name.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { platform } from '../shell/platform'
import { ShellLink } from '../specs/components/parts'
import { AnswerSheet, type AnswerSource } from '../specs/question-sets/AnswerSheet'
import type { SetsClient } from '../specs/question-sets/parts'
import type { GuestOrg } from './orgs'
import { guestHomePath } from './paths'

export function GuestQuestionsPage({ org, setId, client = platform }: { org: GuestOrg; setId: string; client?: SetsClient }) {
  const { t } = useTranslation()
  const { orgId } = org
  const source = useMemo<AnswerSource>(
    () => ({
      load: () => client.call('guest.questionSets.get', { params: { orgId, setId } }),
      answer: (askId, body) => client.call('guest.questionSets.answer', { params: { orgId, askId }, body }),
    }),
    [client, orgId, setId],
  )
  return (
    <AnswerSheet
      source={source}
      orgName={org.name}
      people={null}
      me={null}
      above={
        <nav aria-label={t('web.guest.home.title')} className="text-label-sm">
          <ShellLink href={guestHomePath(org.slug)} className="underline-offset-2 hover:underline" data-guest-home-link="">{t('web.guest.home.link', { org: org.name })}</ShellLink>
        </nav>
      }
    />
  )
}
