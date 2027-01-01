/**
 * What somebody has changed or deleted in the memory service of another company, and not here. An administrator says what holds: what stands here is
 * written there again, or it goes here too.
 */
import { useId, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { LongText } from '../../inbox/pages/Values.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { aboutText, whoseText } from '../words.ts'
import { NotDone } from './entry.tsx'

type Difference = Answer<'memory.service_differences'>['entries'][number]
type Which = Pick<Difference, 'number'> & { memory: string }
/** As the Runtime has it. */
const MOST_AT_ONCE = 1000
const whichOf = ({ id, number }: Difference): Which => ({ memory: id, number })
const nameOf = ({ memory, number }: Which): string => `${number} ${memory}`

export function ServiceDifferences({ area: { id: area, roles } }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { client, address } = useConsole()
  usePlace()
  const after = address.query().get('after') ?? ''
  const known = useAnswer('memory.service_differences', { params: { area }, query: { ...(after && { after }) } })
  const { data } = known
  const mayDecide = maySee({ needs: 'memory.settle_differences' }, roles)
  /** Also from the other pages of the list. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, Which>>(new Map())
  const path = areaPath(area, 'memory', 'service')
  // from what is chosen at that moment: on a slow computer the page can still show for a moment what was settled just now
  const choose = (some: readonly Which[], isOn: boolean): void =>
    setChosen((before) => {
      const next = new Map(before)
      for (const one of some) {
        if (!isOn) next.delete(nameOf(one))
        else if (next.size < MOST_AT_ONCE) next.set(nameOf(one), one)
      }
      return next
    })
  const here = data?.entries.map(whichOf) ?? []
  const isAll = here.length > 0 && here.every((one) => chosen.has(nameOf(one)))
  const shared = {
    area, chosen: [...chosen.values()], known,
    done: () => {
      setChosen(new Map())
      if (after !== '') address.go(path, { replace: true })
      void known.refresh()
    },
  }
  return (
    <Page
      title={t('memoryService.differences')}
      known={known}
      actions={
        data && data.entries.length > 0 && mayDecide ? (
          <div className="flex flex-wrap gap-2">
            <Decide how="write" {...shared} />
            <Decide how="delete" {...shared} />
          </div>
        ) : undefined
      }
    >
      {data && (
        <div className="max-w-3xl">
          {data.entries.length === 0 ? (
            <Notice>{nothingOn(t, after, t('memoryService.differences.none'))}</Notice>
          ) : (
            <>
              <p className="mb-4 max-w-prose text-secondary">
                {t('memoryService.differences.what')} {!mayDecide && t('memoryService.differences.who')}
              </p>
              {mayDecide && (
                <div className="mb-2 flex flex-wrap items-center gap-x-4">
                  <label className="inline-flex min-h-9 items-center gap-2 text-label font-medium pointer-coarse:min-h-11">
                    <input type="checkbox" className="size-4" checked={isAll} disabled={!isAll && chosen.size >= MOST_AT_ONCE} onChange={(event) => choose(here, event.target.checked)} />
                    {t('memoryService.differences.all')}
                  </label>
                  <p id="nothing-chosen" className="text-label text-secondary">
                    {chosen.size === 0 ? t('memoryService.differences.choose') : t('memoryService.differences.count', { count: chosen.size })}
                  </p>
                </div>
              )}
              <ul className="divide-y divide-subtle rounded-lg border bg-paper">
                {data.entries.map((one) => (
                  <OneDifference
                    key={nameOf(whichOf(one))}
                    area={area}
                    entry={one}
                    isChosen={chosen.has(nameOf(whichOf(one)))}
                    isFull={chosen.size >= MOST_AT_ONCE}
                    onChoose={mayDecide ? (isOn) => choose([whichOf(one)], isOn) : null}
                  />
                ))}
              </ul>
            </>
          )}
          <ListPages
            label={t('memory.pages')}
            back={after ? { text: t('memoryService.differences.first'), go: () => address.go(path) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => address.go(`${path}?${new URLSearchParams({ after: data.next! }).toString()}`) }}
          />
        </div>
      )}
      <p className="mt-6">
        <Link to={areaPath(area, 'memory')} className="underline underline-offset-2">
          {t('memory.toList')}
        </Link>
      </p>
    </Page>
  )
}

interface DecideProps {
  how: 'write' | 'delete'
  area: string
  chosen: readonly Which[]
  known: { at: number | null; refresh(): Promise<void> }
  done(): void
}

function Decide({ how, area, chosen, known, done }: DecideProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const settled = useRef<Answer<'memory.settle_differences'> | null>(null)
  const count = chosen.length
  return (
    <ReasonDialog
      label={t(`memoryService.${how}`)}
      confirmLook={how === 'delete' ? 'danger' : 'main'}
      offBecause={count === 0 ? 'nothing-chosen' : null}
      title={t(`memoryService.${how}.title`, { count })}
      confirm={t(`memoryService.${how}`)}
      reasonLabel={t('changes.reason')}
      onOpen={() => (settled.current = null)}
      send={(reason) => client('memory.settle_differences', { params: { area }, body: { entries: [...chosen], how, reason } }).then((answer) => (settled.current = answer))}
      failed={(failure) => <NotDone failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => [t(`memoryService.${how}.said`, { count: settled.current?.done ?? count }), settled.current?.held && t('memories.held.stays')].filter(Boolean).join(' ')}
      onDone={done}
      goesAway
    >
      <p className="text-label">{t(`memoryService.${how}.what`)}</p>
      {how === 'delete' && <p className="text-label">{t('memories.held.stays')}</p>}
    </ReasonDialog>
  )
}

interface OneDifferenceProps {
  area: string
  entry: Difference
  isChosen: boolean
  isFull: boolean
  /** Null: this person may only look. */
  onChoose: ((isOn: boolean) => void) | null
}

function OneDifference({ area, entry, isChosen, isFull, onChoose }: OneDifferenceProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      {onChoose && (
        <span className="flex min-h-6 items-center pointer-coarse:min-h-11">
          <input type="checkbox" className="size-4" aria-label={t('memoryService.differences.chosen')} aria-describedby={id} checked={isChosen} disabled={isFull && !isChosen} onChange={(event) => onChoose(event.target.checked)} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div id={id} className="text-label">
          <LongText text={entry.text} label={t('memory.text')} />
        </div>
        <p className="mt-1 text-label break-words text-secondary">
          <Link to={areaPath(area, 'memory', entry.id)} className="underline underline-offset-2">
            <bdi>{aboutText(texts, entry.about, entry.agent === '')}</bdi>
          </Link>{' '}
          · {whoseText(texts, entry)}
        </p>
        <p className="mt-2">
          <Pill tone={entry.is === 'deleted' ? 'bad' : 'info'}>{t(`memoryService.is.${entry.is}`)}</Pill>
        </p>
      </div>
    </li>
  )
}
