/** "Save as CSV" of the members (SEE-5): everybody whom the filters leave, in the order and with the columns of the list. */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import type { PeopleColumn } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { fileNameOf } from '../../../specs/demands/model'
import { spreadsheetSeparator } from '../../../specs/spreadsheet'
import { saveBlobAs } from '../../audit-export'
import { membersProblem, type MembersProblem } from '../members-model'
import { requestOf, type Asked } from './asked'

export interface ShownPeople {
  asked: Asked
  columns: readonly PeopleColumn[]
}

/** `shown` null: the list was not read yet. */
export function SavePeople({ orgId, shown, onProblem }: { orgId: string; shown: ShownPeople | null; onProblem(problem: MembersProblem | null): void }) {
  const { t } = useTranslation()
  const [state, setState] = useState<'still' | 'saving' | 'saved'>('still')
  const running = useRef(false)
  const save = async () => {
    if (running.current || !shown) return
    running.current = true
    setState('saving')
    onProblem(null)
    try {
      const file = await platform.download('orgs.people.file', { params: { orgId }, query: { ...requestOf(shown.asked), columns: shown.columns.join(), separator: spreadsheetSeparator() } })
      saveBlobAs(await file.blob(), fileNameOf(file.headers.get('content-disposition'), 'members.csv'))
      setState('saved')
    } catch (error) {
      onProblem(membersProblem(error))
      setState('still')
    } finally {
      running.current = false
    }
  }
  return (
    <>
      <SecondaryButton onClick={() => void save()} disabled={!shown} aria-disabled={state === 'saving' || undefined} className="min-h-9 gap-2" data-people-file={state}>
        <Download aria-hidden="true" className="size-4 shrink-0" />{t(state === 'saving' ? 'web.settings.people.saving' : 'web.settings.people.save')}
      </SecondaryButton>
      <span role="status" className="sr-only">{state === 'saved' ? t('web.settings.people.saved') : ''}</span>
    </>
  )
}
