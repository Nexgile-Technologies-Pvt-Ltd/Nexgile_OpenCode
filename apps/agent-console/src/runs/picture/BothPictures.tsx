/** Two runs on the pictures of their workflows, beside each other in one room. A step is chosen in both at once, and the arrow keys go across to the same step of the other run. */
import { besideKey, besideOf, moveFrom, partOfPicture, pixel, runCardSize, type Side, startZoom, beside } from '@nexgile/agent-picture'
import { PictureRoom, StartBox } from '@nexgile/agent-picture/page'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import type { Times } from '../times.ts'
import type { ArrangedProps } from './Arranged.tsx'
import { ARRANGED } from './arranged.ts'
import type { Found } from './CompareTable.tsx'
import { differencesInWords } from './compare-words.ts'
import { PictureTools, searchedIn } from './PictureTools.tsx'
import { StepsOnPicture } from './StepsOnPicture.tsx'
import type { ComparedSide } from './use-side.ts'
import { laneWords } from './words.ts'

const SIDES = [0, 1] as const
const keyOf: Readonly<Record<Side, (key: string) => string>> = { 0: (key) => besideKey(0, key), 1: (key) => besideKey(1, key) }

export interface BothProps extends Found {
  /** The id of the step that is chosen. */
  open: string | null
  /** By the ids of loops, the round that is shown in both. */
  rounds: ReadonlyMap<string, number>
  onStep(id: string, rounds?: ReadonlyMap<string, number>): void
}

/** The same rounds, by the keys of the loops in one of the pictures. */
export const roundsOn = ({ picture }: Pick<ComparedSide, 'picture'>, rounds: BothProps['rounds']): ReadonlyMap<string, number> =>
  new Map(picture.steps.flatMap(({ key, id }) => (rounds.has(id) ? [[key, rounds.get(id)!] as const] : [])))

export function BothPictures(props: BothProps & { times: Times }): ReactNode {
  return <OpenPage<ArrangedProps> page={ARRANGED}>{(arrange) => <Drawn {...props} arrange={arrange} />}</OpenPage>
}

function Drawn({ sides, comparison, compared, open, rounds, onStep, times, arrange }: BothProps & { times: Times; arrange: Parameters<ArrangedProps['children']>[0] }) {
  const { t } = useTexts()
  const room = useRef<HTMLDivElement>(null)
  const [one, other] = sides
  const { time, steps } = comparison
  // two whole pictures are too wide to read them beside each other, and a branch that nobody took says nothing about a difference
  const [isWhole, setWhole] = useState(false)
  const isUsed = ({ standings, differences, id }: (typeof steps)[number]): boolean => id === open || differences.length > 0 || standings.some((standing) => standing !== null && standing.state !== 'not_reached')
  const used = steps.filter(isUsed).map(({ id }) => id)
  const unused = steps.length - used.length
  const pictures = useMemo(() => {
    const shown = new Set(used)
    return [one.picture, other.picture].map((picture) => (isWhole ? picture : partOfPicture(picture, ({ id }) => shown.has(id))))
  }, [one.picture, other.picture, isWhole, used.join(' ')])
  const arrangement = useMemo(() => beside(arrange(pictures[0]!, runCardSize), arrange(pictures[1]!, runCardSize)), [pictures])
  const keys = useMemo(() => pictures.map((picture) => new Map(picture.steps.map(({ id, key }) => [id, key]))), [pictures])
  /** The key in the room of a step, in this run or else in the other one. */
  const keyIn = (id: string | null, side: Side = 0): string | null => {
    if (id === null) return null
    const own = keys[side]!.get(id)
    if (own !== undefined) return besideKey(side, own)
    const there = keys[side === 0 ? 1 : 0]!.get(id)
    return there === undefined ? null : besideKey(side === 0 ? 1 : 0, there)
  }
  const idAt = (key: string): string => {
    const { side, key: own } = besideOf(key)
    return pictures[side]!.steps.find((step) => step.key === own)!.id
  }
  const [active, setActive] = useState<string | null>(null)
  const current = active ?? keyIn(open)
  // a step that is chosen elsewhere takes the keyboard along
  const chosen = useRef(open)
  const go = (key: string): void => {
    setActive(key)
    const card = room.current?.querySelector<HTMLElement>(`[data-step-key="${CSS.escape(key)}"]`)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  useEffect(() => {
    if (open === chosen.current) return
    chosen.current = open
    if (active !== null && idAt(active) === open) return
    const key = keyIn(open)
    setActive(key)
    if (key !== null) room.current?.querySelector(`[data-step-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [open])
  const choose = (key: string): void => {
    setActive(key)
    chosen.current = idAt(key)
    onStep(chosen.current)
  }
  const [zoom, setZoom] = useState(1)
  const drawn = `${one.run.id} ${other.run.id}`
  useEffect(() => {
    if (room.current) setZoom(startZoom(arrangement.width, room.current.clientWidth / pixel()))
  }, [drawn, isWhole])
  const [found, setFound] = useState<ReadonlySet<string>>(new Set())
  const texts = useMemo(() => new Map(SIDES.flatMap((side) => searchedIn(pictures[side]!, besideKey(side, '')))), [pictures])

  const slowOf = (side: Side): ReadonlySet<string> => {
    const key = time && Math.abs(time.ms) >= 1000 && time.ms > 0 === (side === 0) ? time.step.steps[side]?.key : undefined
    return new Set(key === undefined ? [] : [besideKey(side, key)])
  }
  const marks = useMemo(() => SIDES.map((side) => new Map(steps.flatMap((step): Array<[string, ReactNode]> => {
    const own = step.steps[side]
    // other values alone are usual, and a mark at every step would say nothing
    if (!own || step.differences.length === 0 || step.differences[0] === 'values') return []
    const isAlone = step.differences[0] === 'only_here' || step.differences[0] === 'only_there'
    return [[own.key, <span className="rounded bg-info-tint px-1.5 font-semibold text-foreground">{isAlone ? t('picture.compare.alone') : <><span aria-hidden="true">≠</span><span className="sr-only">{differencesInWords(compared, step)}</span></>}</span>]]
  }))), [steps, compared, t])
  const opened = SIDES.map((side) => keyIn(open, side))
  return (
    <div className="flex h-[calc(100dvh-13rem)] max-h-[60rem] min-h-[26rem] min-w-0 flex-col overflow-hidden rounded-lg border lg:sticky lg:top-4" data-both-pictures="">
      <PictureTools texts={texts} found={found} onFound={(all) => setFound(new Set(all))} onStep={(key) => { choose(key); go(key) }} zoom={zoom} onZoom={setZoom} size={arrangement} room={room}>
        {(unused > 0 || isWhole) && <Button aria-pressed={isWhole} title={t('picture.compare.whole.more', { count: unused })} onClick={() => setWhole(!isWhole)}>{t('picture.compare.whole')}</Button>}
      </PictureTools>
      <PictureRoom
        id={drawn} label={t('picture.compare.label', { one: visible(one.name), other: visible(other.name) })} keys={t('picture.compare.keys')} arrangement={arrangement} zoom={zoom} onZoom={setZoom} room={room}
        current={current} onActive={setActive}
        moveTo={(move) => {
          if (current === null) return null
          const { side, key } = besideOf(current)
          const next = moveFrom(pictures[side]!, key, move)
          // no branch on that side: the same step of the other run
          if (next === key && (move === 'beside' ? side === 0 : move === 'before' && side === 1)) return keyIn(idAt(current), side === 0 ? 1 : 0)
          return next === null ? null : besideKey(side, next)
        }}
        laneWords={(lane) => laneWords(t, lane, SIDES.some((side) => pictures[side]!.failure && besideKey(side, pictures[side]!.failure!.key) === lane.key))}
      >
        {SIDES.map((side) => (
          <StartBox key={side} box={arrangement.starts[side]}>
            <span dir="auto" className="block truncate text-[0.8125rem] font-semibold">{visible(sides[side].name)}</span>
            <span className="block truncate text-[0.75rem] text-secondary">{visible(sides[side].release)}, {times.time(sides[side].run.createdAt)}</span>
          </StartBox>
        ))}
        {SIDES.map((side) => {
          const { on, words, name } = sides[side]
          const isOwn = ({ key }: { key: string }) => besideOf(key).side === side
          return (
            <StepsOnPicture
              key={side} picture={pictures[side]!} on={on} placed={arrangement.steps.filter(({ step }) => isOwn(step))} lanes={arrangement.lanes.filter(({ lane }) => isOwn(lane))} keyOf={keyOf[side]}
              chosen={roundsOn(sides[side], rounds)} slow={slowOf(side)} current={current} open={opened[side] !== null && besideOf(opened[side]!).side === side ? opened[side]! : null} found={found} onActive={setActive} onOpen={choose}
              words={words} marks={marks[side]!} whose={visible(name)}
            />
          )
        })}
      </PictureRoom>
    </div>
  )
}
