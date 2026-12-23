/** Who may owe an urgent fix's spec (IMP-5): the project's members who edit work items, the person `me` first (null: nobody is put first, SGN-5). */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectMember } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ownerChoices, type OwnerChoice } from './model'

/** 100 a page: SPC-01 allows 500 members in a project. */
const PAGES_MAX = 5

export function useOwners(client: SpecsClient, orgId: string, projectId: string, me: string | null): OwnerChoice[] {
  const { t } = useTranslation()
  const [members, setMembers] = useState<readonly SpecProjectMember[]>([])
  useEffect(() => {
    let live = true
    void (async () => {
      const out: SpecProjectMember[] = []
      let cursor: string | undefined
      try {
        for (let page = 0; page < PAGES_MAX; page++) {
          const answer = await client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
          out.push(...answer.items)
          if (!answer.nextCursor) break
          cursor = answer.nextCursor
        }
      } catch {
        // the person themselves can still be chosen
      }
      if (live) setMembers(out)
    })()
    return () => {
      live = false
    }
  }, [client, orgId, projectId])
  return useMemo(() => ownerChoices(members, me, { me: t('specs.urgentFixes.field.me'), unnamed: t('specs.members.unnamed') }), [members, me, t])
}
