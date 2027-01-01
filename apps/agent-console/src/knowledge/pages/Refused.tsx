/** Why the Runtime did not do something with a knowledge base, or that nobody knows it yet. */
import type { ReactNode } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Failure } from '../../ui/ReasonDialog.tsx'

/** `reason` of the answer (docs/agents/knowledge-bases.md). */
const WORDS: Readonly<Record<string, TextKey>> = {
  person_only: 'bases.refused.personOnly', no_kinds: 'bases.refused.noKinds', bad_kinds: 'bases.refused.badKinds', is_reading: 'bases.refused.isReading', nothing_to_read: 'bases.refused.nothingToRead', not_paused: 'bases.refused.notPaused', too_little: 'bases.refused.tooLittle', full: 'bases.refused.factsFull',
  exists: 'bases.refused.exists', too_many: 'bases.refused.tooMany', too_many_files: 'bases.refused.tooManyFiles', area_full: 'bases.refused.areaFull', runtime_full: 'bases.refused.runtimeFull', in_use: 'bases.refused.inUse', not_waiting: 'bases.refused.notWaiting', is_gone: 'bases.refused.isGone', no_difference: 'bases.refused.noDifference',
  bad_day: 'bases.refused.badDay', changed: 'bases.refused.changed', not_there: 'bases.refused.notThere', not_allowed: 'shell.error.forbidden', bad_file: 'bases.refused.badFile',
  bad_question: 'bases.refused.badQuestion', bad_place: 'bases.refused.noPlace', too_many_questions: 'bases.refused.tooManyQuestions', nothing_to_measure: 'bases.refused.nothingToMeasure', bad_settings: 'bases.refused.badSettings', no_search: 'bases.refused.noSearch', deleted: 'bases.refused.deleted',
  has_index: 'bases.refused.hasIndex', has_graph: 'bases.refused.hasGraph', stands_outside: 'bases.refused.standsOutside', index_away: 'bases.refused.indexAway', index_wrong: 'bases.refused.indexWrong',
  bad_source: 'bases.refused.badSource', host_inside: 'bases.refused.hostInside', host_never: 'bases.refused.hostNever', bad_sign_in: 'bases.refused.badSignIn', source_exists: 'bases.refused.sourceExists', system_away: 'bases.refused.systemAway', system_wrong: 'bases.refused.systemWrong', place_gone: 'bases.refused.placeGone', rights_there: 'bases.refused.rightsThere', too_many_sources: 'bases.refused.tooManySources', from_source: 'bases.refused.fromSource',
  is_there: 'bases.refused.isThere', too_many_things: 'bases.refused.tooManyThings', switched_off: 'bases.refused.acrossOff', list_off: 'bases.refused.acrossOff', list_stopped: 'bases.refused.listStopped', list_no_person: 'bases.refused.listNoPerson',
  list_no_thing: 'bases.refused.listNoThing', list_no_rights: 'bases.refused.listNoRights', list_no_access: 'bases.refused.listNoAccess', list_no_connection: 'bases.refused.listNoConnection', list_not_connected: 'bases.refused.listNotConnected',
  list_no_package: 'bases.refused.listNoPackage', list_away: 'bases.refused.listAway',
  no_browser: 'bases.refused.noBrowser', area_stopped: 'bases.refused.areaStopped', too_many_tries: 'bases.refused.tooManyTries',
}

const OF_INDEX: readonly string[] = ['index_away', 'index_wrong']

export function Refused({ failure: { error, isHeard }, children }: { failure: Pick<Failure, 'error' | 'isHeard'>; children?: ReactNode }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'bases.unsure')}</Notice>
  const words = error.reason !== null && Object.hasOwn(WORDS, error.reason) ? WORDS[error.reason] : undefined
  if (!words) return <ErrorWords error={error} />
  return (
    <Notice kind="bad" title={t(words)}>
      {/* which index it is and what it said is known only there */}
      {OF_INDEX.includes(error.reason!) && (
        <p lang="en" className="wrap-anywhere">
          {error.message}
        </p>
      )}
      {children}
    </Notice>
  )
}
