/** The graph with its source: what stands there while it is read, and when it cannot be read (GRF-1). */
import { useTranslation } from 'react-i18next'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { LoadingStatus } from '../../shell/LoadingState'
import { GraphView, type GraphViewProps } from './GraphView'
import { type GraphSource, useMapEntries } from './source'

export function GraphScreen({ source, ...props }: Omit<GraphViewProps, 'read'> & { source: GraphSource }) {
  const { t } = useTranslation()
  const { answer, ...read } = useMapEntries(source)
  if (answer) return <GraphView read={{ ...read, answer }} {...props} />
  if (read.error !== null && !read.isReading) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-start gap-3 px-4 py-10" data-map-failed="">
        <Notice>{t('companyMap.failed.title')}</Notice>
        <SecondaryButton onClick={() => void read.again()}>{t('companyMap.failed.again')}</SecondaryButton>
      </div>
    )
  }
  return (
    <div className="grid h-full min-h-[20rem] place-items-center p-3" data-map-loading="">
      <LoadingStatus>{t('companyMap.loading')}</LoadingStatus>
    </div>
  )
}
