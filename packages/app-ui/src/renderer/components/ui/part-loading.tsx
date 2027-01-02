import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Spinner } from '@nexgile/ui'

/** Most parts are there sooner: a sign that comes and goes at once only flickers, and is read out for nothing */
const AFTER_MS = 500

/**
 * Stands where a page will be that is still fetched. One that takes longer (a slow line, a full workspace) says so, and is not
 * taken for an empty page.
 */
export function PartLoading(props: Record<`data-${string}`, string>) {
  const { t } = useTranslation()
  const [isLong, setLong] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div className="flex flex-1 items-center justify-center p-6" {...props}>
      {isLong && <span className="flex items-center gap-2 text-label text-tertiary"><Spinner /><span aria-hidden>{t('common.loading')}</span></span>}
    </div>
  )
}
