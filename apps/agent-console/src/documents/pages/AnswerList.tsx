/** What owners have said when two approved sources disagreed, and the draft of a rule that comes of it. */
import { useId, type MouseEvent } from 'react'
import type { Answer } from '../../api/client.ts'
import { OutsideBox, Quote } from '../../inbox/pages/Values.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'

type One = Answer<'pages.answers'>['answers'][number]

export function AnswerList({ area }: { area: string }) {
  const { t } = useTexts()
  const known = useAnswer('pages.answers', { params: { area } })
  return (
    <Page title={t('documents.answers')} known={known}>
      <p className="mb-4 max-w-prose text-secondary">{t('documents.answers.about')}</p>
      {known.data?.answers.length === 0 && <Notice>{t('documents.answers.none')}</Notice>}
      {known.data?.answers.map((answer) => <OneAnswer key={`${answer.package} ${answer.agent} ${answer.field} ${answer.at}`} area={area} answer={answer} />)}
      <p className="mt-6">
        <Link to={areaPath(area, 'pages')} className="underline underline-offset-2">
          {t('documents.toList')}
        </Link>
      </p>
    </Page>
  )
}

function OneAnswer({ area, answer: { package: name, agent, field, values, said, right, note, by, at, run, draft } }: { area: string; answer: One }) {
  const { t, language } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className="mb-6 max-w-3xl rounded-lg border bg-paper px-4 py-3">
      <h2 id={id} className="text-label-lg font-semibold break-words">
        {visible(field)}
      </h2>
      <p className="mb-3 text-label break-words text-secondary">
        {t('documents.answers.of', { agent, package: name })} · {t('documents.answers.by', { who: visible(by.name ?? by.id), at: momentIn(language, Date.parse(at)) })} ·{' '}
        <Link to={areaPath(area, 'runs', run)} aria-describedby={id} className="underline underline-offset-2">
          {t('documents.answers.run')}
        </Link>
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {said.map(({ title, owner, quote }, side) => (
          <OutsideBox key={side} source={visible(title)} note={`${t('documents.owner', { owner })} · ${t(right === side ? 'documents.answers.right' : 'documents.answers.notRight')}`}>
            {quote !== null && <Quote text={quote} />}
          </OutsideBox>
        ))}
      </div>
      {values === 'other_person' && <p className="mt-3 max-w-prose text-label text-secondary">{t('documents.answers.other_person')}</p>}
      {right === null && <p className="mt-3 text-label font-medium">{t('documents.answers.nobody')}</p>}
      {note !== null && <Quote text={note} />}
      {draft && (
        <div className="mt-3">
          <p className="mb-2 max-w-prose text-label">{t('documents.answers.draft', { path: draft.path })}</p>
          <Button aria-describedby={id} onClick={(event) => save(draft, event)}>{t('documents.answers.save')}</Button>
        </div>
      )}
    </section>
  )
}

/** The browser writes the file itself: nothing leaves the page. */
function save({ path, text }: NonNullable<One['draft']>, { currentTarget: { ownerDocument } }: MouseEvent<HTMLButtonElement>): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/yaml' }))
  const link = ownerDocument.createElement('a')
  link.href = url
  link.download = path.split('/').at(-1)!
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
