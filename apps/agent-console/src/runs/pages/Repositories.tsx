/** The Git repositories on a workbench (TOL-5): on which branch the agent works in each one, what became of it, and what the server says of the last push. */
import { Fragment } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { isWeb } from '../../ui/web.ts'
import type { Workbench } from '../workbench.ts'

type Repository = Workbench['repositories'][number]

const TONES: Record<Repository['state'], PillTone> = { waiting: 'none', unchanged: 'none', changed: 'info', pushed: 'info', open: 'good', failed: 'bad' }
const toneOf = ({ state, checks }: Repository): PillTone => (checks === 'red' && (state === 'open' || state === 'pushed') ? 'bad' : TONES[state])
/** What nobody has asked for yet, and what the server still works on while nobody waits, says nothing. */
const CHECKS: Partial<Record<Repository['checks'], TextKey>> = {
  green: 'workbenches.repositories.checks.green', red: 'workbenches.repositories.checks.red', not_answered: 'workbenches.repositories.checks.not_answered', none: 'workbenches.repositories.checks.none',
}

export function Repositories({ repositories, isGoing }: { repositories: readonly Repository[]; isGoing: boolean }) {
  const { t } = useTexts()
  return (
    <section aria-label={t('workbenches.repositories')} className="rounded-xl border bg-paper p-4 text-label" data-repositories>
      <h3 className="text-label-lg font-semibold">{t('workbenches.repositories')}</h3>
      {/* three columns are wider than a small phone with larger letters or wider spaces */}
      <div className="mt-2 overflow-x-auto" tabIndex={0} role="group" aria-label={t('workbenches.repositories')}>
        <table className="w-full text-left">
          <thead className="border-b text-secondary">
            <tr>{(['name', 'branch', 'state'] as const).map((name) => <th key={name} scope="col" className="py-1.5 pr-3 font-medium last:pr-0">{t(`workbenches.repositories.${name}`)}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-subtle">
            {repositories.map((one) => {
              const { connection, repository, branch, state, pullRequest, address } = one
              // files can be different already, and the Runtime looks at them only before the box goes
              const says = <Pill tone={toneOf(one)}>{t(`workbenches.repositories.is.${isGoing && state === 'unchanged' ? 'noCommit' : state}`, { number: visible(pullRequest ?? '') })}</Pill>
              return (
                <tr key={`${connection} ${repository}`} className="align-top" data-repository={repository}>
                  <th scope="row" className="py-2 pr-3 font-medium break-words"><Breaks text={visible(repository)} /></th>
                  <td className="py-2 pr-3 break-words">{branch === null ? <span className="text-secondary">{t('workbenches.repositories.noBranch')}</span> : <Breaks text={visible(branch)} />}</td>
                  <td className="py-2">{state === 'open' && address !== null && isWeb(address) ? <a href={address} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{says}</a> : says}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <ul className="mt-2 space-y-1.5 empty:hidden">
        {repositories.map((one) => (
          <Fragment key={`${one.connection} ${one.repository}`}>
            <Line one={one} isGoing={isGoing} isAlone={repositories.length === 1} />
            {one.unsent !== null && (one.state === 'open' || one.state === 'pushed') && <li className="break-words" data-unsent>{t('workbenches.repositories.unsent', { on: nameOf(one, repositories.length === 1) })}</li>}
          </Fragment>
        ))}
      </ul>
    </section>
  )
}

/** A long name goes on in the next line behind a stroke, and not in the middle of a word. */
const Breaks = ({ text }: { text: string }) => text.split(/(?<=[/])/).map((part, nth) => <Fragment key={nth}>{nth > 0 && <wbr />}{part}</Fragment>)

/** What the server has of it. A number alone could be that of every repository here. */
function nameOf({ repository, pullRequest, branch }: Pick<Repository, 'repository' | 'pullRequest' | 'branch'>, isAlone: boolean): string {
  const name = visible(pullRequest ?? branch ?? repository)
  return isAlone || pullRequest === null ? name : `${visible(repository)} ${name}`
}

/** What the table has no room for: that it waits, what the checks have said, and why something did not work. */
function Line({ one: { repository, state, checks, pullRequest, branch, tries, mostTries, waitsSince, why }, isGoing, isAlone }: { one: Repository; isGoing: boolean; isAlone: boolean }) {
  const { t } = useTexts()
  const on = nameOf({ repository, pullRequest, branch }, isAlone)
  if (state === 'failed' || why !== null) return why === null ? null : <li className="break-words text-destructive">{isAlone ? visible(why) : t('workbenches.repositories.why', { repository: visible(repository), why: visible(why) })}</li>
  if (waitsSince !== null && isGoing) return <li className="flex gap-2"><Icon name="clock" className="mt-0.5" /><span className="min-w-0 break-words">{t(tries === 0 ? 'workbenches.repositories.waits' : 'workbenches.repositories.waits.again', { on, nth: tries, most: mostTries })}</span></li>
  const says = CHECKS[checks]
  return says === undefined ? null : <li className="break-words">{t(says, { on, tries, most: mostTries })}</li>
}
