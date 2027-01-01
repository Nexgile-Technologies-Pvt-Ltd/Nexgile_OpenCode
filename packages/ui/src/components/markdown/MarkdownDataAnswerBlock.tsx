/**
 * MarkdownDataAnswerBlock: the card of an answer to a question about data (WIS-5), from a ```data-answer fence with the file that `database_answer` wrote:
 * `{"src": "…/answer-0123456789ab.json"}`. The card is read from the file and never from the fence, so that a number is what the database gave and not what stands in
 * the text of an agent. With `{"asked": "…", "organisation": "…"}` the chat keeps nothing but which question it was (USE-2), and the host draws what it knows of it. A file that is no card, or that is gone, says so. A card that the app did not write (`notOurs`) is shown as unchecked, and there is nothing to do with it.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { BarChart3 } from 'lucide-react'
import { type AnswerCard, askedOfBlock, cardOf } from '@nexgile/shared/databases/answer'
import { usePlatform } from '../../context/PlatformContext'
import { DataAnswerActionsContext, DataAskedContext, DataInPictureContext } from '../data-answer/actions'
import { ANSWER_BUTTON, DataAnswerCard } from '../data-answer/DataAnswerCard'
import { MarkdownAnswerContext, MarkdownBlockPathContext } from './save-as-artifact'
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
  const Asked = React.useContext(DataAskedContext)
  const isPicture = React.useContext(DataInPictureContext)
  const [message, block] = [React.useContext(MarkdownAnswerContext), React.useContext(MarkdownBlockPathContext)]
  const at = React.useMemo(() => (message && block ? { ...message, block } : null), [message, block])
  const src = React.useMemo(() => sourceOf(code), [code])
  const asked = React.useMemo(() => askedOfBlock(code), [code])
  const [state, setState] = React.useState<{ src: string | null; first: AnswerCard | null; card: AnswerCard | null; isWrong: boolean }>({ src: null, first: null, card: null, isWrong: false })
  const [tries, setTries] = React.useState(0)
  React.useEffect(() => {
    if (src === null || !onReadFile || isPicture) return
    let isOver = false
    onReadFile(src).then((text) => cardOf(JSON.parse(text))).catch(() => null).then((card) => { if (!isOver) setState({ src, first: card, card, isWrong: card === null }) })
    return () => { isOver = true }
  }, [src, onReadFile, isPicture, tries])
  if (isPicture) return <div className={className}><PreviewBlockFrame><PreviewBlockHeader icon={<BarChart3 />} title={t('dataAnswer.title')} /></PreviewBlockFrame></div>
  if (asked) {
    return (
      <div className={className} data-answer-card="asked">
        {Asked ? <Asked key={asked.id} {...asked} /> : (
          <PreviewBlockFrame>
            <PreviewBlockHeader icon={<BarChart3 />} title={t('dataAnswer.title')} />
            <p className="m-0 px-3 py-3 text-label text-secondary">{t('dataAnswer.askedElsewhere')}</p>
          </PreviewBlockFrame>
        )}
      </div>
    )
  }
  const read = state.src === src ? state : null
  if (read?.card) return <DataAnswerCard card={read.card} className={className} actions={Actions && !read.card.notOurs && <Actions card={read.card} first={read.first ?? read.card} at={at} onCard={(card) => setState((last) => ({ ...last, card }))} />} />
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
