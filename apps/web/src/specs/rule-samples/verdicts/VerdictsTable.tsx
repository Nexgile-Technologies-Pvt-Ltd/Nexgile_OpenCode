/**
 * EAS-6: the rows of a table that came back: the rule, what the expert says, and what becomes of it. A row that is not understood says so with
 * its place in the file, and whoever brought the file says what it means. Where a page is narrow, a row is a card.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { RULE_GRADES, type RuleGrade, type VerdictFileRow, type VerdictFileState } from '@nexgile/platform-client'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { nameProps } from '../../../shell/display'
import { ShellLink } from '../../components/parts'
import { SPECS_FILTER_SELECT, SPECS_LINK, SPECS_LINK_WRAP } from '../../components/specs-styles'
import { featurePath, openPointPath } from '../../paths'
import { GRADED_KEYS } from '../model'
import { doesOf, needsAnswer, peopleOf, placeWords, problemWords, rightWords, ruleName, SURE_KEYS, verdictsOf } from './model'

/** What a person says of a row: what it means, that it is left out, or that it is as it was read. */
export type Decision = { answer: RuleGrade | null } | { leftOut: boolean }

export interface VerdictsTableProps {
  rows: readonly VerdictFileRow[]
  state: VerdictFileState
  caption: string
  orgSlug: string
  projectKey: string
  /** Something is on its way: nothing else can be pressed. */
  busy: boolean
  /** Null while the project can only be read. */
  onDecide: ((row: VerdictFileRow, decision: Decision) => void) | null
}

const QUIET = 'w-fit rounded-sm text-start underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'

const NOTHING = () => {}

export function VerdictsTable({ rows, state, caption, orgSlug, projectKey, busy, onDecide: decide }: VerdictsTableProps) {
  const { t } = useTranslation()
  /** Read from the file and not taken over yet: each row can be decided. */
  const isRead = state === 'read' && decide !== null
  const onDecide = decide ?? NOTHING
  return (
    <table className="verdicts-table" data-verdicts-table={rows.length}>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th scope="col" className="verdicts-rule">{t('specs.verdictFiles.column.rule')}</th>
          <th scope="col" className="verdicts-words">{t('specs.verdictFiles.column.words')}</th>
          <th scope="col" className="verdicts-verdict">{t('specs.verdictFiles.column.verdict')}</th>
          <th scope="col" className="verdicts-remark">{t('specs.verdictFiles.column.remark')}</th>
          <th scope="col" className="verdicts-by">{t('specs.verdictFiles.column.by')}</th>
          <th scope="col" className="verdicts-does">{t('specs.verdictFiles.column.does')}</th>
          {isRead && <th scope="col" className="verdicts-out"><span className="sr-only">{t('specs.verdictFiles.ask.leaveOut')}</span></th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const name = ruleName(row.rule, t)
          // a file that nobody can take over any more does nothing
          const does = state === 'read' && !isRead ? null : doesOf(row, state)
          const names = row.answer === null && row.remark === null && row.right === null ? [] : peopleOf(row)
          const right = rightWords(row)
          return (
            <tr key={row.id} data-verdict-row={row.id} data-verdict-state={row.state} data-verdict-does={row.does ?? ''}>
              <th scope="row" className="verdicts-rule">
                {row.rule?.feature ? <ShellLink href={featurePath(orgSlug, projectKey, row.rule.feature)} className={SPECS_LINK_WRAP}><span {...nameProps(name, 40)} /></ShellLink> : <span {...nameProps(name, 40)} />}
              </th>
              <td className="verdicts-words">
                {row.rule && <p dir="auto">{ruleWords(row.rule.text)}</p>}
                {row.rule && row.now !== 'same' && <p className="verdicts-more" data-verdict-now={row.now}>{row.now === 'gone' || row.nowText === null ? t('specs.verdictFiles.row.gone') : t('specs.verdictFiles.row.now', { text: ruleWords(row.nowText) })}</p>}
                {row.words !== null && <p className="verdicts-more" data-verdict-words="">{t('specs.verdictFiles.row.inFile', { text: ruleWords(row.words) })}</p>}
                <Unclear row={row} isRead={isRead} busy={busy} onDecide={(decision) => onDecide(row, decision)} />
              </td>
              <td className="verdicts-verdict">
                {row.answer === null ? (
                  row.said === '' ? <span className="text-muted-foreground">{t('specs.verdictFiles.row.none')}</span> : <b dir="auto">{row.said}</b>
                ) : (
                  <>
                    <b>{verdictsOf(row).map((key) => t(key)).join(' / ')}</b>
                    {row.sure !== null && row.sure !== 'sure' && <span className="verdicts-more" data-verdict-sure={row.sure}>{t(SURE_KEYS[row.sure])}</span>}
                  </>
                )}
                {row.before && <Before row={row} />}
              </td>
              <td className="verdicts-remark">
                {right !== null && <p dir="auto" data-verdict-right="">{t('specs.verdictFiles.row.right', { text: right })}</p>}
                {row.remark !== null && <p dir="auto">{row.remark}</p>}
                {row.others.map((other, i) => {
                  const is = rightWords(other)
                  return is === null ? null : <p key={i} className="verdicts-more" dir="auto">{t('specs.verdictFiles.row.otherRight', { name: other.name ?? t('specs.ruleChecks.somebody'), answer: t(GRADED_KEYS[other.answer]), text: is })}</p>
                })}
              </td>
              <td className="verdicts-by" data-verdict-by={names.length}>
                {names.map((n, i) => <span key={i}>{i > 0 && ', '}{n === null ? <span className="text-muted-foreground">{t(i === 0 ? 'specs.verdictFiles.row.nobody' : 'specs.ruleChecks.somebody')}</span> : <bdi>{n}</bdi>}</span>)}
              </td>
              <td className="verdicts-does">
                {does && <span className="verdicts-chip" data-tone={does.tone}>{t(does.key)}</span>}
                {row.point !== null && <ShellLink href={openPointPath(orgSlug, projectKey, row.point)} className={`${SPECS_LINK} verdicts-more`} data-verdict-point={row.point}>{t('specs.verdictFiles.does.toPoint', { number: row.point })}</ShellLink>}
                {isRead && row.state === 'left_out' && row.answer !== null && <button type="button" className={`${QUIET} verdicts-more`} disabled={busy} onClick={() => onDecide(row, { leftOut: false })} aria-label={t('specs.verdictFiles.ask.takeAfterAllOf', { rule: name })} data-verdict-act="take">{t('specs.verdictFiles.ask.takeAfterAll')}</button>}
              </td>
              {isRead && (
                <td className="verdicts-out">
                  {(row.state === 'new' || row.state === 'changes') && (
                    <button type="button" className="verdicts-leave" disabled={busy} onClick={() => onDecide(row, { leftOut: true })} aria-label={t('specs.verdictFiles.ask.leaveOutOf', { rule: name })} title={t('specs.verdictFiles.ask.leaveOut')} data-verdict-act="leave-out">
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  )}
                </td>
              )}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Before({ row }: { row: VerdictFileRow }) {
  const { t } = useTranslation()
  const right = rightWords(row.before!)
  const values = { name: row.expert ?? t('specs.ruleChecks.somebody'), answer: t(GRADED_KEYS[row.before!.answer]) }
  return <span className="verdicts-more" data-verdict-before={row.before!.answer}>{right === null ? t('specs.verdictFiles.row.before', values) : t('specs.verdictFiles.row.beforeRight', { ...values, text: right })}</span>
}

/** Why the row is not taken over by itself, with its place in the file, and what the person here can say about it. */
function Unclear({ row, isRead, busy, onDecide }: { row: VerdictFileRow; isRead: boolean; busy: boolean; onDecide(decision: Decision): void }) {
  const { t } = useTranslation()
  const id = useId()
  const words = problemWords(row)
  if (!words) return null
  const at = placeWords(row)
  const place = t(at.key, at.values)
  const undo = (does: () => void): ReactNode =>
    isRead && <button type="button" className={QUIET} disabled={busy} onClick={does} aria-label={t('specs.verdictFiles.ask.undoOf', { place })} data-verdict-act="undo">{t('specs.verdictFiles.ask.undo')}</button>
  if (row.decided && row.answer !== null && row.state !== 'left_out') {
    return (
      <p className="verdicts-more flex flex-wrap gap-x-2" data-verdict-decided={row.answer}>
        <span>{place}: {t('specs.verdictFiles.row.youSaid', { answer: t(GRADED_KEYS[row.answer]) })}</span>
        {undo(() => onDecide({ answer: null }))}
      </p>
    )
  }
  return (
    <div className="verdicts-unclear" data-verdict-problem={row.problem}>
      <p>{place}: {t(words.key, words.values)}</p>
      {row.state === 'left_out' && row.answer === null && undo(() => onDecide({ leftOut: false }))}
      {isRead && row.state === 'problem' && needsAnswer(row) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          {row.problem === 'two_verdicts' && row.answer !== null ? (
            <button type="button" className={QUIET} disabled={busy} onClick={() => onDecide({ answer: row.answer })} aria-label={t('specs.verdictFiles.ask.thisOneOf', { answer: t(GRADED_KEYS[row.answer]), place })} data-verdict-act="this">{t('specs.verdictFiles.ask.thisOne')}</button>
          ) : (
            <>
              <label htmlFor={`${id}-means`} className="font-medium">{t('specs.verdictFiles.ask.label')}</label>
              <select
                id={`${id}-means`}
                className={`${SPECS_FILTER_SELECT} min-w-0 max-w-full`}
                value=""
                disabled={busy}
                aria-label={t('specs.verdictFiles.ask.labelOf', { place })}
                onChange={(event) => {
                  const value = event.target.value
                  if (value === 'leave_out') onDecide({ leftOut: true })
                  else if (value !== '') onDecide({ answer: value as RuleGrade })
                }}
                data-verdict-means=""
              >
                <option value="">{t('specs.verdictFiles.ask.choose')}</option>
                {RULE_GRADES.map((grade) => <option key={grade} value={grade}>{t(GRADED_KEYS[grade])}</option>)}
                <option value="leave_out">{t('specs.verdictFiles.ask.leaveOut')}</option>
              </select>
            </>
          )}
        </div>
      )}
    </div>
  )
}
