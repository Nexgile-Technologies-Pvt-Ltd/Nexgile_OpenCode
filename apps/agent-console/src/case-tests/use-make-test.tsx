/** The button at a run that makes a test out of it, or the way to the one that somebody has made already (docs/agents/case-tests.md). */
import { type ReactNode, useEffect, useState } from 'react'
import type { ApiError } from '../api/client.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, isHeard, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { Link } from '../ui/Link.tsx'
import { Failed } from './pages/Refusal.tsx'
import type { TestState } from './words.ts'

export interface MakeTest {
  /** The run of which one is made now, or was tried last. */
  run: string | null
  isBusy: boolean
  /** Why nothing came of it. */
  failure: ReactNode
  make(run: string): Promise<void>
}

export interface MakeTestOptions {
  area: string
  /** When the page heard last which tests there are, and how it asks anew. */
  at: number | null
  refresh(): Promise<void>
  /** The test of a run, as far as the page knows. */
  testOf(run: string): string | null
  onMade(test: string): void
}

/** The Runtime makes one of each run, however often it is asked. */
export function useMakeTest({ area, at, refresh, testOf, onMade }: MakeTestOptions): MakeTest {
  const { client } = useConsole()
  const [state, setState] = useState<{ run: string; failure: ApiError | Lost | null } | null>(null)
  // the answer got lost, and what the page knows now says that it was done after all
  const arrived = state?.failure instanceof Lost && isHeard(at, state.failure.since) ? testOf(state.run) : null
  useEffect(() => {
    if (arrived === null) return
    setState(null)
    onMade(arrived)
  }, [arrived])
  const isBusy = state !== null && state.failure === null
  return {
    run: state?.run ?? null,
    isBusy,
    failure: state === null || state.failure === null || arrived !== null ? null : <Failed failure={state.failure} at={at} />,
    async make(run) {
      if (isBusy) return
      setState({ run, failure: null })
      try {
        const { id } = await client('case_tests.make', { params: { area, run }, body: {} })
        setState(null)
        onMade(id)
      } catch (error) {
        setState({ run, failure: failureOf(error) })
        void refresh()
      }
    },
  }
}

export interface MakeTestButtonProps {
  /** What the run is called: a list has one such button in each line. */
  name: string
  run: string
  caseTest: { id: string; state: TestState } | null
  may: boolean
  making: MakeTest
  /** The address of a test that is there. */
  pathOf(test: string): string
  /** The one that stands beside the list. */
  open?: string | null
  /** Somebody goes to one that is there. */
  onOpen?(): void
}

export function MakeTestButton({ name, run, caseTest, may, making, pathOf, open = null, onOpen }: MakeTestButtonProps) {
  const { t } = useTexts()
  if (caseTest !== null) {
    const words = t(`caseTests.at.${caseTest.state}`)
    return (
      <Link to={pathOf(caseTest.id)} onClick={onOpen} aria-label={t('caseTests.at', { state: words, name })} aria-current={open === caseTest.id ? 'true' : undefined} className="inline-flex min-h-8 items-center font-medium underline underline-offset-2 pointer-coarse:min-h-11">
        {words}
      </Link>
    )
  }
  if (!may) return null
  const isIt = making.isBusy && making.run === run
  return (
    <Button disabled={making.isBusy} aria-label={isIt ? undefined : t('caseTests.make.from', { name })} onClick={() => void making.make(run)} className="font-normal!">
      {t(isIt ? 'caseTests.making' : 'caseTests.make')}
    </Button>
  )
}
