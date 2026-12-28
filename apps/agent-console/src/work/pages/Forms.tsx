/** `work/<area>/forms`: what the person can hand in, and `forms/<id>`: one form. It is the start of a workflow by hand (docs/agents/starts.md), in other words. */
import type { Answer } from '../../api/client.ts'
import { NoSuchPage } from '../../shell/NoSuchPage.tsx'
import { StartByHand, type StartWords } from '../../starts/pages/StartByHand.tsx'
import { workPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { useId, useState } from 'react'
import type { WorkPageProps } from '../work-pages.ts'
import { Main } from '../WorkFrame.tsx'

type Start = Answer<'starts.list'>['starts'][number]

/** More than these do not stand on one screen, so the page has a search for them. */
const FEW = 10
const WORDS: StartWords = { title: 'work.forms.of', go: 'work.forms.send', real: 'work.forms.real', started: 'work.forms.sent', there: 'work.forms.there', toThere: 'work.forms.toCase', toList: 'work.forms.all' }

export function Forms({ area, look, rest: [id, ...more] }: WorkPageProps) {
  return <Main>{more.length > 0 ? <NoSuchPage /> : id === undefined ? <AllForms area={area} look={look} /> : <StartByHand key={id} area={area} id={id} words={WORDS} />}</Main>
}

const titleOf = ({ title, workflowTitle, workflow }: Start): string => title ?? workflowTitle ?? workflow

function AllForms({ area, look }: Pick<WorkPageProps, 'area' | 'look'>) {
  const { t, language } = useTexts()
  const id = useId()
  const [search, setSearch] = useState('')
  const known = useAnswer('starts.list', { params: { area: area.id } })
  const all = (known.data?.starts ?? []).filter(({ kind, isForYou }) => kind === 'manual' && isForYou).sort((a, b) => titleOf(a).localeCompare(titleOf(b), language))
  const isLong = useIsLong(all.length > FEW)
  const words = search.trim().toLocaleLowerCase(language)
  const found = all.filter((one) => [titleOf(one), one.workflowTitle].some((text) => text?.toLocaleLowerCase(language).includes(words)))
  useHeard(() => (words === '' ? null : t('work.forms.found', { count: found.length })), { when: `${words} ${found.length}`, isAnswer: true })
  return (
    <Page title={t('work.forms')} known={known}>
      {all.length === 0 ? (
        <Notice>{look?.contact ? t('work.forms.none.ask', { contact: visible(look.contact) }) : t('work.forms.none')}</Notice>
      ) : (
        <div className="space-y-4">
          {isLong && (
            <div className="max-w-md">
              <label htmlFor={`${id}-search`} className="mb-1 block text-label text-secondary">
                {t('work.forms.search')}
              </label>
              <input id={`${id}-search`} type="search" maxLength={200} value={search} onChange={(event) => setSearch(event.target.value)} className={FIELD} />
            </div>
          )}
          {found.length === 0 && <Notice>{t('work.forms.notFound')}</Notice>}
          <ul className="grid max-w-5xl gap-4 sm:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]">
            {found.map((one) => (
              <li key={one.id} className="relative min-w-0 rounded-xl border border-subtle p-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus-ring hover:bg-fill-hover">
                <h2 className="text-label-lg font-semibold break-words">
                  <Link to={workPath(area.id, 'forms', one.id)} className="outline-none after:absolute after:inset-0 after:rounded-xl">
                    {visible(titleOf(one))}
                  </Link>
                </h2>
                {one.title !== null && one.workflowTitle !== null && one.workflowTitle !== one.title && <p className="text-label break-words text-secondary">{visible(one.workflowTitle)}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Page>
  )
}
