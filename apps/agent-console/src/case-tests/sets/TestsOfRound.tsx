/** Beside why marks of a round were low: tests out of these runs, how they are drawn, and what came of the last ones that somebody has made (EVA-6). */
import { type ReactNode, useId, useState } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { CARD } from '../../ui/card.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { MayCome } from '../../ui/Page.tsx'
import { makePath, setPath } from './address.ts'
import { ChooseTests } from './ChooseTests.tsx'
import { Covered, Making, Numbers } from './parts.tsx'
import { stateText } from './words.ts'

/** `low`: so many runs have a low mark. */
export function TestsOfRound({ area, round, low }: { area: AreaOfMe; round: { id: string; name: string }; low: number }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [isAgain, setAgain] = useState(false)
  const known = useAnswer('case_sets.list', { params: { area: area.id }, query: { round: round.id } }, { every: (last) => (last?.sets[0]?.state === 'making' ? 1_500 : 15_000) })
  const mayMake = maySee({ needs: 'case_sets.make' }, area.roles)
  const newest = known.data?.sets[0]
  if (known.data === undefined || (newest === undefined && (!mayMake || low === 0))) return null
  const all = makePath(area.id, { round: { id: round.id, reason: null } })
  return (
    <section aria-labelledby={id} data-tests-of-round className={CARD}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">{t('caseSets.numbers', { count: newest && !isAgain ? newest.runs : low })}</h2>
      {newest === undefined || isAgain ? (
        <ChooseTests area={area.id} which={{ round: { id: round.id, low: true } }} moreAt={all} usualName={round.name} onMade={() => { setAgain(false); void known.refresh() }} />
      ) : (
        <div className="space-y-3 text-label">
          <p className="wrap-anywhere"><Link to={setPath(area.id, newest.id)} className="font-medium underline underline-offset-2"><bdi>{visible(newest.name)}</bdi></Link> <span className="text-secondary">· {stateText(texts, newest)}</span></p>
          {newest.state === 'making' ? <Making set={newest} /> : <Made area={area.id} set={newest.id} again={mayMake && <button type="button" onClick={() => setAgain(true)} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('caseSets.make.again')}</button>} />}
        </div>
      )}
    </section>
  )
}

/** Only one set says what its tests cover, and not the list. */
function Made({ area, set, again }: { area: string; set: string; again: ReactNode }) {
  const { t } = useTexts()
  const known = useAnswer('case_sets.get', { params: { area, set } }, { every: 30_000 })
  const { data } = known
  if (!data) return <MayCome known={known} />
  const isToLook = data.look.done < data.look.need && (data.may.includes('change') || data.may.includes('agree'))
  return (
    <>
      <Numbers set={data.set} pathOf={(only) => setPath(area, set, only)} />
      {data.covers && <Covered covers={data.covers} />}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <LinkButton to={isToLook ? setPath(area, set, { test: data.look.tests.find((one) => !data.look.seen.includes(one))! }) : setPath(area, set)}>{t(isToLook ? 'caseSets.look' : 'caseSets.open', { count: data.look.need })}</LinkButton>
        {again}
      </div>
    </>
  )
}
