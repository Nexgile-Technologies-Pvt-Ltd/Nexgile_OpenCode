/**
 * MarkdownDataAnswerBlock: the card of an answer to a question about data (WIS-5), from a ```data-answer fence with the file that `database_answer` wrote:
 * `{"src": "…/answer-0123456789ab.json"}`. The card is read from the file and never from the fence, so that a number is what the database gave and not what stands in
 * the text of an agent. A file that is no card, or that is gone, says so.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { BarChart3 } from 'lucide-react'
import { type AnswerCard, cardOf } from '@nexgile/shared/databases/answer'
import { usePlatform } from '../../context/PlatformContext'
import { DataAnswerActionsContext } from '../data-answer/actions'
import { ANSWER_BUTTON, DataAnswerCard } from '../data-answer/DataAnswerCard'
import { PreviewBlockError, PreviewBlockFrame, PreviewBlockHeader, PreviewBlockLoading } from './PreviewBlockChrome'

function sourceOf(code: string): string | null {
  try {
    const { src } = JSON.parse(code) as { src?: unknown }
    return typeof src === 'string' && src !== '' ? src : null
  } catch {
    return null
  }
}

export function MarkdownDataAnswerBlock({ code, className }: { code: string; className?: string }) {
  const { t } = useTranslation()
  const { onReadFile } = usePlatform()
  const Actions = React.useContext(DataAnswerActionsContext)
  const src = React.useMemo(() => sourceOf(code), [code])
  const [state, setState] = React.useState<{ src: string | null; card: AnswerCard | null; isWrong: boolean }>({ src: null, card: null, isWrong: false })
  const [tries, setTries] = React.useState(0)
  React.useEffect(() => {
    if (src === null || !onReadFile) return
    let isOver = false
    onReadFile(src).then((text) => cardOf(JSON.parse(text))).catch(() => null).then((card) => { if (!isOver) setState({ src, card, isWrong: card === null }) })
    return () => { isOver = true }
  }, [src, onReadFile, tries])
  const read = state.src === src ? state : null
  if (read?.card) return <DataAnswerCard card={read.card} className={className} actions={Actions && <Actions card={read.card} onCard={(card) => setState({ src, card, isWrong: false })} />} />
  const isWrong = src === null || !onReadFile || read?.isWrong
  return (
    <div className={className} data-answer-card={isWrong ? 'wrong' : 'reading'}>
      <PreviewBlockFrame>
        <PreviewBlockHeader icon={<BarChart3 />} title={t('dataAnswer.title')} />
        {isWrong
          ? <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3"><PreviewBlockError className="p-0">{t('dataAnswer.notThere')}</PreviewBlockError>{src !== null && onReadFile && <button type="button" className={ANSWER_BUTTON} onClick={() => setTries((n) => n + 1)}>{t('dataAnswer.again')}</button>}</div>
          : <PreviewBlockLoading>{t('dataAnswer.reading')}</PreviewBlockLoading>}
      </PreviewBlockFrame>
    </div>
  )
}
