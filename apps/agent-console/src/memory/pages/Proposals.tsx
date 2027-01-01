/**
 * What a model has found worth keeping in a case, and waits for a person: Keep, or Not. An agent reads nothing of it before somebody has said Keep
 * (docs/agents/memory.md).
 */
import { useId } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { LongText, OutsideBox } from '../../inbox/pages/Values.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Lost } from '../../state/lost.ts'
import { Button, type Look } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { momentIn } from '../../ui/time.ts'
import { aboutText, fromProgram, kindText, whoseText } from '../words.ts'
import { useAnsweredLines } from './answered-lines.ts'

export type Proposal = Answer<'memory.proposals'>['proposals'][number]
/** As whom somebody reads them: with the buttons, or without. */
export const asOf = ({ roles }: AreaOfMe): ProposalListProps['as'] => (maySee({ needs: 'memory.answer_proposal' }, roles) ? 'answers' : 'reads')
type Deed = { does: 'keep' } | { does: 'replace'; version: number } | { does: 'refuse' }

export interface ProposalListProps {
  area: string
  timeZone: string
  proposals: readonly Proposal[]
  /** `own`: they are about whoever looks at them, who can only say no. `read`: whoever looks at them may not answer. */
  as: 'answers' | 'own' | 'reads'
  /** Beside other things, with less of each. */
  isShort?: boolean
  /** When the page heard last. */
  at: number | null
  refresh(): Promise<unknown>
}

const REFUSED: Record<string, TextKey> = { changed: 'memories.waits.refused.changed', full: 'memories.waits.refused.full', held: 'memories.refused.held' }

/** Somebody else was faster, or it was deleted meanwhile. */
const isOvertaken = (why: ApiError | Lost): boolean => why instanceof ApiError && (why.reason === 'decided' || why.code === 'not_found')

export function ProposalList({ area, timeZone, proposals, as, isShort = false, at, refresh }: ProposalListProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const lines = useAnsweredLines<Deed['does']>({
    at, refresh, isOvertaken,
    isThere: (id) => proposals.some((one) => one.id === id),
    say: (ended) => t(`memories.waits.done.${ended === 'overtaken' ? 'decided' : ended}`),
  })
  const answer = (id: string, place: number, deed: Deed): Promise<void> =>
    lines.answer({ id, place }, deed.does, () => (as === 'own' ? client('my_memory.refuse_proposal', { params: { area, proposal: id } }) : client('memory.answer_proposal', { params: { area, proposal: id }, body: deed })))
  return (
    <div ref={lines.top} tabIndex={-1}>
      <div role="alert" className="mb-3 empty:hidden">
        {lines.isOvertaken && <Notice>{t('memories.waits.done.decided')}</Notice>}
      </div>
      <ul ref={lines.list} className={isShort ? 'divide-y divide-subtle' : 'space-y-4'}>
        {proposals.map((one, place) => {
          const why = lines.failureOf(one.id)
          return (
            <OneProposal
              key={one.id} area={area} timeZone={timeZone} proposal={one} as={as} isShort={isShort} isBusy={lines.isBusy}
              answer={(deed) => void answer(one.id, place, deed)}
              failure={why && <NotAnswered why={why} at={at} />}
            />
          )
        })}
      </ul>
    </div>
  )
}

function NotAnswered({ why, at }: { why: ApiError | Lost; at: number | null }) {
  const { t } = useTexts()
  if (why instanceof Lost) return <NoAnswer text="documents.unsure" at={at} lost={why} />
  const words = why.reason === null ? undefined : REFUSED[why.reason]
  return words ? <Notice kind="bad">{t(words)}</Notice> : <ErrorWords error={why} />
}

interface OneProposalProps extends Pick<ProposalListProps, 'area' | 'timeZone' | 'as'> {
  proposal: Proposal
  isShort: boolean
  isBusy: boolean
  answer(deed: Deed): void
  failure: React.ReactNode
}

/** A model wrote the fact, and the sentence is somebody's: both are only text. */
function OneProposal({ area, timeZone, proposal, as, isShort, isBusy, answer, failure }: OneProposalProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const { text, about, run, case: key, kind, sentence, place, overAt, against, expiresAt, program } = proposal
  const day = (at: string): string => momentIn(language, Date.parse(at), timeZone)
  const from = program !== null ? t('memories.waits.fromProgram', { from: fromProgram(texts, program, timeZone) }) : key === null ? t('memories.waits.fromNothing') : t('memories.waits.from', { key: visible(key) })
  const now = against?.now ?? null
  const button = (label: TextKey, deed: Deed, look: Look = 'usual') => (
    <Button look={look} disabled={isBusy} aria-describedby={id} onClick={() => answer(deed)}>
      {t(label)}
    </Button>
  )
  return (
    <li tabIndex={-1} aria-labelledby={id} data-proposal={proposal.id} className={isShort ? 'py-3 first:pt-0 last:pb-0' : 'rounded-lg border bg-paper px-4 py-3'}>
      <div id={id} className="font-medium">
        <LongText text={text} label={t('memories.waits.fact')} />
      </div>
      <p className="mt-1 mb-2 text-label break-words text-secondary">
        <bdi>{aboutText(texts, about)}</bdi> ·{' '}
        {key === null || run === null || as === 'own' ? (
          <bdi>{from}</bdi>
        ) : (
          <Link to={areaPath(area, 'runs', run)} className="underline underline-offset-2">
            <bdi>{from}</bdi>
          </Link>
        )}
        {!isShort && program === null && ` · ${whoseText(texts, proposal)}`}
      </p>
      {sentence === null ? (
        !isShort && <p className="text-label text-secondary">{t('memories.waits.kind', { kind: kindText(texts, kind) })}</p>
      ) : (
        <OutsideBox source={place === '' ? t('memories.waits.said') : t('memories.waits.saidIn', { place: visible(place) })} note={isShort ? undefined : t('memories.waits.kind', { kind: visible(kind) })}>
          <LongText text={sentence} label={t('memories.waits.sentence')} />
        </OutsideBox>
      )}
      {against !== null &&
        (now === null ? (
          <p className="mt-2 text-label">{t('memories.waits.against.gone', { number: against.number })}</p>
        ) : (
          <div className="mt-2">
            <OutsideBox source={t('memories.waits.against', { entry: `${against.number}.${now.version}` })}>
              <LongText text={now.text} label={t('memory.text')} />
            </OutsideBox>
          </div>
        ))}
      {overAt !== null && <p className="mt-2 text-label">{t('memories.waits.holds', { at: day(overAt) })}</p>}
      {!isShort && <p className="mt-2 text-label text-secondary">{t('memories.waits.until', { at: day(expiresAt) })}</p>}
      {as !== 'reads' && (
        <div className="mt-3 flex flex-wrap gap-3">
          {as === 'answers' && now !== null && button('memories.waits.replace', { does: 'replace', version: now.version }, 'main')}
          {as === 'answers' && (now === null ? button('memories.waits.keep', { does: 'keep' }, 'main') : button('memories.waits.both', { does: 'keep' }))}
          {button('memories.waits.not', { does: 'refuse' })}
        </div>
      )}
      <div role="alert" className="mt-3 empty:hidden">
        {failure}
      </div>
    </li>
  )
}
