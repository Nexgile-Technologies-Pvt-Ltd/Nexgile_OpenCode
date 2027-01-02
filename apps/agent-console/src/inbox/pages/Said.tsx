/** What people said about an approval: questions and their answers, decisions, and the requests before this one. */
import { type Fields, moneyIn } from '@nexgile/agent-spec/values'
import { channelName } from '../../channels/kinds.ts'
import type { Times } from '../../runs/times.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { roleName } from '../../ui/role-name.ts'
import type { Approval } from '../words.ts'
import { Section } from './parts.tsx'
import { OutsideBox, Quote, Values } from './Values.tsx'

type Decision = Approval['decisions'][number]

export function SaidBefore({ view, times }: { view: Approval; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  if (view.questions.length + view.decisions.length === 0) return null
  const listed = new Intl.ListFormat(texts.language, { type: 'disjunction' })
  return (
    <Section title={t('inbox.said')}>
      <ul className="space-y-3">
        {view.questions.map(({ id, text, askedBy, askedAt, to, role, state, answer, answeredBy, answeredAt }) => (
          <li key={id} className="text-label">
            <p className="break-words">
              {t('inbox.said.asked', { who: visible(askedBy), whom: to.length > 0 ? listed.format(to.map(visible)) : roleName(texts, role ?? '') })} <span className="text-secondary">{times.moment(askedAt)}</span>
            </p>
            {text && <Quote text={text} />}
            {answeredBy ? (
              <>
                <p className="break-words">
                  {t('inbox.said.answered', { who: visible(answeredBy) })} {answeredAt && <span className="text-secondary">{times.moment(answeredAt)}</span>}
                </p>
                {answer && <Quote text={answer} />}
              </>
            ) : (
              <p className="text-secondary">{t(state === 'open' ? 'inbox.said.waits' : 'inbox.said.noAnswer')}</p>
            )}
          </li>
        ))}
        {view.decisions.map((decision, index) => (
          <li key={index} className="text-label">
            <DecisionLine decision={decision} fields={view.inputFields} times={times} />
          </li>
        ))}
      </ul>
    </Section>
  )
}

export function DecisionLine({ decision: { person, answer, reason, wanted, at, goesAt, takenBackAt, channel, isAboutThem }, fields, times }: { decision: Decision; fields: Fields; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <>
      <p className="break-words">
        {answer === 'yes' && goesAt ? t('inbox.said.yes.later', { who: visible(person), at: times.moment(goesAt) }) : t(answer === 'yes' ? 'inbox.said.yes' : 'inbox.said.no', { who: visible(person) })}{' '}
        <span className="text-secondary">
          {times.moment(at)}
          {channel && ` · ${t('inbox.said.in', { channel: channelName(texts, channel) })}`}
        </span>
      </p>
      {takenBackAt && (
        <p className="font-medium break-words">
          {t('inbox.said.takenBack', { who: visible(person) })} <span className="font-normal text-secondary">{times.moment(takenBackAt)}</span>
        </p>
      )}
      {isAboutThem && <p className="text-secondary">{t('inbox.said.aboutThem')}</p>}
      {reason && <Quote text={reason} />}
      {wanted && (
        <div className="mt-1">
          <OutsideBox source={t('inbox.said.wanted', { who: visible(person) })}>
            <Values value={wanted} fields={fields} times={times} />
          </OutsideBox>
        </div>
      )}
    </>
  )
}

export function Earlier({ view, times }: { view: Approval; times: Times }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const place = address.get()
  if (view.earlier.length === 0 || place.kind !== 'area') return null
  return (
    <Section title={t('inbox.earlier')}>
      <ul className="space-y-3">
        {view.earlier.map(({ id, state, amount, askedAt, endedReason, decisions }) => (
          <li key={id} className="text-label">
            <p>
              <Link to={areaPath(place.area, 'inbox', id)} className="underline underline-offset-2">
                {t('inbox.earlier.one', { at: times.moment(askedAt) })}
              </Link>
              {amount && ` · ${moneyIn(language, amount)}`} · {t(`inbox.earlier.${state}`)}
            </p>
            {decisions.length === 0 && endedReason && <p className="break-words text-secondary">{visible(endedReason)}</p>}
            {decisions.map((decision, index) => (
              <DecisionLine key={index} decision={decision} fields={view.inputFields} times={times} />
            ))}
          </li>
        ))}
      </ul>
    </Section>
  )
}
