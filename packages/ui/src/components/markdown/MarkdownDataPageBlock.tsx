/**
 * MarkdownDataPageBlock: a page with the answer to a question about data that somebody kept (WIS-5), from a ```data-page fence with which one it is. The host draws it,
 * and asks the database with the rights of whoever reads. Where a host cannot ask, it says so: no number stands in the text.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { BarChart3 } from 'lucide-react'
import { pageOfBlock } from '@nexgile/shared/databases/answer'
import { DataInPictureContext, DataPageContext } from '../data-answer/actions'
import { PreviewBlockError, PreviewBlockFrame, PreviewBlockHeader } from './PreviewBlockChrome'

export function MarkdownDataPageBlock({ code, className }: { code: string; className?: string }) {
  const { t } = useTranslation()
  const Page = React.useContext(DataPageContext)
  const isPicture = React.useContext(DataInPictureContext)
  const kept = React.useMemo(() => pageOfBlock(code), [code])
  if (isPicture) return <div className={className}><PreviewBlockFrame><PreviewBlockHeader icon={<BarChart3 />} title={kept?.title || t('dataAnswer.title')} /></PreviewBlockFrame></div>
  if (Page && kept) return <div className={className} data-kept-page={kept.page}><Page pageId={kept.page} title={kept.title} /></div>
  return (
    <div className={className} data-kept-page="none">
      <PreviewBlockFrame>
        <PreviewBlockHeader icon={<BarChart3 />} title={kept?.title || t('dataAnswer.title')} />
        {kept ? <div className="px-3 py-3 text-label text-secondary" data-elsewhere="">{t('dataAnswer.elsewhere')}</div> : <PreviewBlockError>{t('dataAnswer.notThere')}</PreviewBlockError>}
      </PreviewBlockFrame>
    </div>
  )
}
