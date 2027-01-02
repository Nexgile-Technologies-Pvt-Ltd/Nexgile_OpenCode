/**
 * The pages for employees, at `/work`: talk with the agents they may use, fill in forms, and find their own cases (docs/agents/work.md). They are a front of their
 * own on the same program: a person sees and does here what their roles allow in the Console too, and nothing here says that there is one.
 */
import { useEffect, useMemo } from 'react'
import type { Answer } from '../api/client.ts'
import { hasWork, isHere, type AreaOfMe } from '../pages/index.ts'
import { withArea } from '../shell/areas.ts'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { OpenPage, PageGuard } from '../shell/OpenPage.tsx'
import { CHOOSE_AREA } from '../shell/choose-area.ts'
import { PART_OFF } from '../shell/part-off.ts'
import { type Place, workPath } from '../state/address.ts'
import { InOtherWords, useAnswer, useConsole } from '../state/console.tsx'
import { PagesForTests } from '../ui/ForTests.tsx'
import { WhosePages } from '../ui/Page.tsx'
import { visible } from '../ui/outside.ts'
import { giveColour } from './look.ts'
import { type WorkPage, WORK_PAGES } from './work-pages.ts'
import { textsAtWork } from './words.ts'
import { Main, WorkFrame } from './WorkFrame.tsx'

const [CHAT] = WORK_PAGES as [WorkPage]

export function WorkApp({ me, place, isOff, lost }: { me: Answer<'me.get'>; place: Extract<Place, { kind: 'work' }>; /** Its pages were here a moment ago, and somebody has turned them off. */ isOff: boolean; /** The name of the area, when they had a role in it a moment ago. */ lost: string | undefined }) {
  const { address, memory } = useConsole()
  const areas: readonly AreaOfMe[] = me.areas.filter(hasWork)
  const area = areas.find(({ id }) => id === place.area) ?? null
  const page = area && (WORK_PAGES.find((one) => one.path === place.page && isHere(one, area)) ?? null)

  const last = memory.get('area')
  const start = place.area === '' ? (areas.find(({ id }) => id === last) ?? areas[0]) : area && place.page === '' ? area : undefined
  const goTo = start ? workPath(start.id, CHAT.path) : null
  useEffect(() => {
    if (goTo !== null) address.go(goTo, { replace: true })
  }, [address, goTo])
  useEffect(() => {
    if (!area) return
    memory.set('area', area.id)
    memory.set('lastAreas', withArea(memory.get('lastAreas'), area.id))
  }, [area?.id, memory])

  return (
    <InOtherWords words={textsAtWork}>
      {area ? <InArea key={area.id} me={me} areas={areas} area={area} page={page} rest={place.rest} isGoing={goTo !== null} /> : <WorkFrame me={me} areas={areas} area={null} page="" look={null}>{goTo === null && <Main>{isOff ? <OpenPage page={PART_OFF} /> : lost !== undefined ? <OpenPage page={CHOOSE_AREA} areas={areas} lost={lost} /> : <NoSuchPage />}</Main>}</WorkFrame>}
    </InOtherWords>
  )
}

interface InAreaProps {
  me: Answer<'me.get'>
  areas: readonly AreaOfMe[]
  area: AreaOfMe
  page: WorkPage | null
  rest: readonly string[]
  /** The address goes on to another page in this moment. */
  isGoing: boolean
}

function InArea({ me, areas, area, page, rest, isGoing }: InAreaProps) {
  const { data: known, error } = useAnswer('work.get', { params: { area: area.id } })
  const data = known ?? (error ? null : undefined)
  // asked again from time to time, with the same answer
  const look = useMemo(() => data, [JSON.stringify(data)])
  useEffect(() => (look?.colour ? giveColour(look.colour) : undefined), [look?.colour])
  const of = visible(look?.name ?? area.name)
  const whose = useMemo(() => ({ of, area: areas.length > 1 ? visible(area.name) : undefined }), [of, area.name, areas.length > 1])
  return (
    <WhosePages value={whose}>
      <WorkFrame me={me} areas={areas} area={area} page={page?.path ?? ''} look={look}>
        <PagesForTests value={area.isForTests === true}>
          <PageGuard>
          {page ? <OpenPage key={page.path} page={{ ...page, path: `work/${page.path}` }} area={area} me={me} look={look} rest={rest} /> : !isGoing && <Main><NoSuchPage /></Main>}
          </PageGuard>
        </PagesForTests>
      </WorkFrame>
    </WhosePages>
  )
}
