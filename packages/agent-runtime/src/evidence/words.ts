/** The words of the files for an auditor, in the languages of the Console. */
import type { ProofId } from '@nexgile/agent-spec/content-rules'
import type { CsvLanguage } from '../usage/index.ts'
import type { ChangeKind, ShownChange } from './changes.ts'

interface FileWords {
  kinds: Record<ProofId, string>
  changes: Record<ChangeKind, string>
  by: Record<Exclude<ShownChange['by']['kind'], 'person'>, string>
  yes: string
  no: string
  /** Without a name: nobody here has it any more. */
  gone: string
  endless: string
  /** Of a day on which something was counted, and how many of it were exceptions. */
  exceptionsOf(kind: string): string
  least(fact: string): string
  most(fact: string): string
  ends: Record<'taken' | 'left' | 'settings' | 'away' | 'closed', string>
  columns: Record<'about' | 'at' | 'by' | 'case' | 'change' | 'count' | 'created' | 'day' | 'email' | 'ended' | 'endedBy' | 'ends' | 'event' | 'exceptions' | 'givenBy' | 'isWhole' | 'key' | 'kind' | 'link' | 'more' | 'person' | 'reason' | 'reasonEnd' | 'role' | 'run' | 'since' | 'start' | 'until' | 'used' | 'why', string>
  readme(about: { area: string; id: string; from: string; to: string; timeZone: string; at: string; by: string | null; cut: readonly string[]; most: number; check: string }): string[]
}

export const WORDS: Record<CsvLanguage, FileWords> = {
  en: {
    kinds: {
      runs: 'What each run did', approvals: 'Approvals of people', answers: 'Answers of people', decisions: 'Decisions of rules', stops: 'Stops', texts: 'Texts in which something was found', faults: 'Faults, and what followed',
      releases: 'Releases that came into use', roles: 'Roles given and taken', deleted: 'People whose data was deleted', settings: 'Settings that somebody changed', keys: 'Keys and passwords made, changed and taken away',
      lists: 'Signed lists over the record', sign_ins: 'Sign-ins of people',
    },
    changes: {
      setting: 'Setting changed', settings_file: 'Started with another settings file', rules: 'Rules of the organization taken in', rules_ended: 'Rules of the organization ended', role_given: 'Role given', role_taken: 'Role taken',
      key_made: 'Access key made', key_ended: 'Access key ended', secret_given: 'Password or key given', secret_removed: 'Password or key removed', old_secret_ended: 'Old password or key ended', encryption_key: 'Another key encrypts',
      release: 'Release in use',
      help_opened: 'Support of Nexgile let in', help_refused: 'Support of Nexgile refused', help_ended: 'Look of the support over', help_looked: 'Support of Nexgile looked at',
    },
    by: { access_key: 'Access key', studio: 'Studio', server: 'At the server', program: 'The Runtime itself' },
    yes: 'yes', no: 'no', gone: 'not known here any more', endless: 'without end',
    exceptionsOf: (kind) => `${kind}: exceptions`, least: (fact) => `${fact}: least`, most: (fact) => `${fact}: most`,
    ends: { taken: 'taken', left: 'has left', settings: 'the settings give it no more', away: 'was away for too long', closed: 'the account was closed' },
    columns: {
      about: 'About', at: 'Time (UTC)', by: 'By', case: 'Case', change: 'What', count: 'How many', created: 'Made', day: 'Day', email: 'Email', ended: 'Ended', endedBy: 'Ended by', ends: 'Ends', event: 'Entry of the record', exceptions: 'Exceptions',
      givenBy: 'Given by', isWhole: 'Counted to the end', key: 'Access key', kind: 'Kind', link: 'Page in the Console', more: 'More', person: 'Person', reason: 'Reason', reasonEnd: 'Reason of the end', role: 'Role', run: 'Run', since: 'Since',
      start: 'Begins with', until: 'Until', used: 'Last used', why: 'What was not as the rule says',
    },
    readme: ({ area, id, from, to, timeZone, at, by, cut, most, check }) => [
      `Evidence of the area "${area}" (${id})`,
      `From ${from} to ${to}, in the time zone ${timeZone}. Made on ${at}${by === null ? '' : ` by ${by}`}.`,
      '',
      'This is what the record of this area holds about the time. It is no certificate, and it takes the place of no auditor and no lawyer.',
      'The files name people who work here. Give them only to somebody who has to know. No text of a case is in them.',
      '',
      'counts.csv      How often each kind of thing happened, and how many of them were not as the rule says. An empty field: nothing in the record could show it.',
      'exceptions.csv  Each one that was not as the rule says, with its run and its entry in the record.',
      'changes.csv     Who changed a setting, a key, a password, a role or a release, when and why.',
      'roles.csv       Who had which role in this time, from when until when.',
      'keys.csv        The access keys for programs that worked in this time. A key itself is nowhere, only how it begins.',
      'days.csv        Each day: the counts, and the least and the most of each number that a rule for a standard asks for. Empty: nobody looked on that day.',
      'SHA256SUMS      The digests of all these files.',
      '',
      ...cut.map((name) => `${name} ends after ${most} lines. Take a shorter time for the others.`), ...(cut.length > 0 ? [''] : []),
      'To see that no file was changed: sha256sum --check SHA256SUMS',
      `To see that nobody has changed the record itself, at the server: ${check}`,
      'What the numbers in days.csv mean: docs/agents/rules-for-laws.md of Nexgile OpenCode.',
    ],
  },
  de: {
    kinds: {
      runs: 'Was jeder Lauf tat', approvals: 'Genehmigungen von Personen', answers: 'Antworten von Personen', decisions: 'Entscheidungen von Regeln', stops: 'Stopps', texts: 'Texte, in denen etwas gefunden wurde', faults: 'Störungen und was darauf folgte',
      releases: 'Versionen, die in Gebrauch kamen', roles: 'Vergebene und zurückgenommene Rollen', deleted: 'Personen, deren Daten gelöscht wurden', settings: 'Einstellungen, die jemand geändert hat', keys: 'Schlüssel und Passwörter: neu, geändert, zurückgenommen',
      lists: 'Signierte Listen über das Protokoll', sign_ins: 'Anmeldungen von Personen',
    },
    changes: {
      setting: 'Einstellung geändert', settings_file: 'Start mit einer anderen Einstellungsdatei', rules: 'Regeln der Organisation übernommen', rules_ended: 'Regeln der Organisation beendet', role_given: 'Rolle vergeben', role_taken: 'Rolle zurückgenommen',
      key_made: 'Zugangsschlüssel erstellt', key_ended: 'Zugangsschlüssel beendet', secret_given: 'Passwort oder Schlüssel eingetragen', secret_removed: 'Passwort oder Schlüssel entfernt', old_secret_ended: 'Altes Passwort oder alter Schlüssel beendet',
      encryption_key: 'Ein anderer Schlüssel verschlüsselt', release: 'Version in Gebrauch',
      help_opened: 'Support von Nexgile hereingelassen', help_refused: 'Support von Nexgile abgelehnt', help_ended: 'Einblick des Supports beendet', help_looked: 'Support von Nexgile hat angesehen',
    },
    by: { access_key: 'Zugangsschlüssel', studio: 'Studio', server: 'Am Server', program: 'Die Runtime selbst' },
    yes: 'ja', no: 'nein', gone: 'hier nicht mehr bekannt', endless: 'ohne Ende',
    exceptionsOf: (kind) => `${kind}: Ausnahmen`, least: (fact) => `${fact}: kleinster Wert`, most: (fact) => `${fact}: größter Wert`,
    ends: { taken: 'zurückgenommen', left: 'hat das Unternehmen verlassen', settings: 'die Einstellungen geben sie nicht mehr', away: 'war zu lange nicht hier', closed: 'das Konto wurde geschlossen' },
    columns: {
      about: 'Betrifft', at: 'Zeit (UTC)', by: 'Durch', case: 'Fall', change: 'Was', count: 'Wie oft', created: 'Erstellt', day: 'Tag', email: 'E-Mail', ended: 'Beendet', endedBy: 'Beendet durch', ends: 'Endet', event: 'Eintrag im Protokoll',
      exceptions: 'Ausnahmen', givenBy: 'Vergeben durch', isWhole: 'Bis zum Ende gezählt', key: 'Zugangsschlüssel', kind: 'Art', link: 'Seite in der Konsole', more: 'Mehr', person: 'Person', reason: 'Grund', reasonEnd: 'Grund für das Ende', role: 'Rolle',
      run: 'Lauf', since: 'Seit', start: 'Beginnt mit', until: 'Bis', used: 'Zuletzt benutzt', why: 'Was nicht so war, wie die Regel es sagt',
    },
    readme: ({ area, id, from, to, timeZone, at, by, cut, most, check }) => [
      `Nachweise des Bereichs „${area}“ (${id})`,
      `Von ${from} bis ${to}, in der Zeitzone ${timeZone}. Erstellt am ${at}${by === null ? '' : ` durch ${by}`}.`,
      '',
      'Das ist, was das Protokoll dieses Bereichs über diese Zeit weiß. Es ist kein Zertifikat und ersetzt weder eine Prüfung noch eine Rechtsberatung.',
      'Die Dateien nennen Personen, die hier arbeiten. Geben Sie sie nur an jemanden weiter, der das wissen muss. Kein Text eines Falls steht darin.',
      '',
      'counts.csv      Wie oft jede Art von Ereignis vorkam, und wie oft es dabei nicht so war, wie die Regel es sagt. Leer: Nichts im Protokoll könnte das zeigen.',
      'exceptions.csv  Jedes Ereignis, das nicht so war, wie die Regel es sagt, mit seinem Lauf und seinem Eintrag im Protokoll.',
      'changes.csv     Wer eine Einstellung, einen Schlüssel, ein Passwort, eine Rolle oder eine Version geändert hat, wann und warum.',
      'roles.csv       Wer in dieser Zeit welche Rolle hatte, von wann bis wann.',
      'keys.csv        Die Zugangsschlüssel für Programme, die in dieser Zeit galten. Ein Schlüssel selbst steht nirgends, nur sein Anfang.',
      'days.csv        Jeder Tag: was gezählt wurde, und der kleinste und der größte Wert jeder Zahl, nach der eine Regel für einen Standard fragt. Leer: An diesem Tag hat niemand nachgesehen.',
      'SHA256SUMS      Die Prüfsummen aller dieser Dateien.',
      '',
      ...cut.map((name) => `${name} endet nach ${most} Zeilen. Wählen Sie für die anderen eine kürzere Zeit.`), ...(cut.length > 0 ? [''] : []),
      'So prüfen Sie, dass keine Datei geändert wurde: sha256sum --check SHA256SUMS',
      `So prüfen Sie am Server, dass niemand das Protokoll selbst geändert hat: ${check}`,
      'Was die Zahlen in days.csv bedeuten: docs/agents/rules-for-laws.md von Nexgile OpenCode.',
    ],
  },
}
