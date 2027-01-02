/**
 * The time zone notice above the shared app (WEB-12 step 10): "Work that starts by itself goes by the workspace's clock. Use
 * your time zone, <zone>, for it?" with Use it and Not now. The rules are in `timezone-notice.ts`.
 */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { browserTimeZone } from '../../format'
import { browserPage } from '../../host/page'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { answeredWorkspaces, markAnswered, offersTimeZone, withTimeZone } from './timezone-notice'

type NoticeState = { kind: 'hidden' } | { kind: 'offered' | 'saving' | 'failed'; zone: string }

interface TimeZoneNoticeProps {
  api: Pick<ElectronAPI, 'readPreferences' | 'writePreferences'>
  workspaceId: string
  /** The workspace's time zone: a browser in the same one is offered nothing. */
  clock: string | undefined
}

export function TimeZoneNotice({ api, workspaceId, clock }: TimeZoneNoticeProps) {
  const { t } = useTranslation()
  const page = useMemo(() => browserPage(), [])
  const [state, setState] = useState<NoticeState>({ kind: 'hidden' })

  useEffect(() => {
    setState({ kind: 'hidden' })
    if (answeredWorkspaces(page).includes(workspaceId)) return
    const zone = browserTimeZone()
    let current = true
    api.readPreferences().then(({ content }) => {
      if (current && offersTimeZone(content, zone, clock)) setState({ kind: 'offered', zone })
    }, () => {
      // Without the preferences there is nothing to offer
    })
    return () => {
      current = false
    }
  }, [api, workspaceId, clock, page])

  if (state.kind === 'hidden') return null
  const { zone } = state

  const answered = () => {
    markAnswered(page, workspaceId)
    setState({ kind: 'hidden' })
  }
  const use = async () => {
    setState({ kind: 'saving', zone })
    try {
      // Read again: another tab may have changed the preferences since
      const { content } = await api.readPreferences()
      const next = offersTimeZone(content, zone) ? withTimeZone(content, zone, Date.now()) : null
      if (next !== null) {
        const result = await api.writePreferences(next)
        if (!result.success) throw new Error(result.error ?? 'writePreferences failed')
      }
      answered()
    } catch {
      setState({ kind: 'failed', zone })
    }
  }

  return (
    <div data-timezone-notice="" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-background px-4 py-1.5 font-sans text-label-sm text-foreground">
      <span role="status">{t('cloud.timezone.notice', { zone })}</span>
      <div className="flex items-center gap-2">
        <PrimaryButton disabled={state.kind === 'saving'} onClick={() => void use()} data-timezone-use="">{t('cloud.timezone.use')}</PrimaryButton>
        <SecondaryButton disabled={state.kind === 'saving'} onClick={answered} data-timezone-not-now="">{t('cloud.timezone.notNow')}</SecondaryButton>
      </div>
      {state.kind === 'failed' && <span role="alert" className="text-destructive">{t('cloud.timezone.failed')}</span>}
    </div>
  )
}
