/** One point of the assessment, or one control: how it stands, why, and its files (GRD-3). */
import { useTranslation } from 'react-i18next'
import { Paperclip } from 'lucide-react'
import type { StudioControlState } from '@nexgile/platform-client'
import { formatDate, formatList } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK } from '../../changes/parts'
import { BADGE } from '../../judges/parts'
import { studioContentRulesPath } from '../../paths'
import { SMALL_BUTTON } from '../parts'
import { State } from '../RuleParts'
import { nameOr } from '../words'
import { FileNames } from './FileNames'
import { type Line, STATE_LOOKS } from './model'
import type { Steps } from './PapersPage'

export function StateMark({ state }: Pick<StudioControlState, 'state'>) {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${STATE_LOOKS[state]}`} data-control-state={state}>{t(`studio.contentRules.papers.state.${state}`)}</span>
}

export function LineRow({ line, ...steps }: Steps & { line: Line }) {
  const { t } = useTranslation()
  const { set, slug, papers, onOpen } = steps
  const { id, title, now, files, said, isOlder, key } = line
  const isControl = !key.startsWith(`${set}:`)
  const ofRules = now && now.state !== null ? <State state={now.state === 'outside' ? 'needs_answer' : now.state} /> : null
  return (
    <li className="flex min-w-0 flex-col gap-1.5 py-3" data-papers-line={id} data-line-state={isControl ? (said?.state ?? 'not_assessed') : (now?.state ?? 'none')} data-line-files={files.length}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 basis-64 text-label-sm wrap-anywhere"><span className="font-medium">{id}</span> {title}</p>
        {isControl ? <StateMark state={said?.state ?? 'not_assessed'} /> : ofRules ?? <span className={`${BADGE} bg-fill-selected text-secondary`}>{t('studio.contentRules.papers.point.none')}</span>}
      </div>
      {isControl && now && now.rules.length > 0 && (
        <p className="text-label-sm text-secondary wrap-anywhere" data-line-product={now.state ?? 'none'}>
          {t('studio.contentRules.papers.product', { state: t(`studio.contentRules.papers.point.${now.state ?? 'none'}`) })}. {t('studio.contentRules.papers.productWhy', { rules: formatList(now.rules.map((rule) => rule.title)) })}
        </p>
      )}
      {said && said.reason !== '' && <p dir="auto" className="whitespace-pre-line text-label-sm wrap-anywhere" data-line-reason="">{said.reason}</p>}
      {said && (
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">
          {said.evidence && <>{t('studio.contentRules.papers.evidenceIs', { grade: t(`studio.contentRules.papers.evidence.${said.evidence}`) })}. </>}
          {t('studio.contentRules.papers.givenBy', { name: nameOr(t, said.changedBy), date: formatDate(said.changedAt) })}
        </p>
      )}
      {isOlder && <p className="text-label-sm font-medium" data-line-older="">{t('studio.contentRules.papers.older', { edition: said!.edition })}</p>}
      {!isControl && now?.answer?.words && <p dir="auto" className="whitespace-pre-line text-label-sm wrap-anywhere">{now.answer.words}</p>}
      <FileNames files={files} {...steps} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {isControl && papers.mayChange && (
          <SecondaryButton onClick={() => onOpen({ what: 'state', line })} className={SMALL_BUTTON} aria-label={t(said ? 'studio.contentRules.papers.changeOf' : 'studio.contentRules.papers.giveOf', { point: id })} data-line-give={id}>
            {t(said ? 'studio.contentRules.papers.change' : 'studio.contentRules.papers.give')}
          </SecondaryButton>
        )}
        {papers.mayChange && now && (
          <SecondaryButton onClick={() => onOpen({ what: 'files', line })} className={SMALL_BUTTON} aria-label={t('studio.contentRules.papers.addFileOf', { point: id })} data-line-files-open={id}>
            <span className="inline-flex items-center gap-1.5"><Paperclip aria-hidden="true" className="size-4" />{t('studio.contentRules.papers.addFile')}</span>
          </SecondaryButton>
        )}
        {!isControl && now && (now.state === 'outside' || now.rules.some((rule) => rule.state === 'needs_answer' || rule.state === 'old')) && (
          <ShellLink href={studioContentRulesPath(slug, { view: 'sets', set })} aria-label={t('studio.contentRules.papers.answerOf', { point: id })} className={`${LINK} inline-flex min-h-8 items-center px-1 max-md:min-h-11`} {...{ 'data-line-answer': id }}>{t('studio.contentRules.papers.answer')}</ShellLink>
        )}
      </div>
    </li>
  )
}
