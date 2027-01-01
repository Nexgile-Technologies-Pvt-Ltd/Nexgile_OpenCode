/**
 * SRC-6 (#908): which code sees every file, whoever may open it (`files: 'platform'` and `readFilesAs('platform', …)`,
 * packages/db/src/db.ts). A file that was copied from a document system is shown only to who may open it there, and the
 * database checks that for every query (the policy `source_readers`). The word `platform` takes the check away, so each
 * file that uses it is here, with what of a file leaves it: nothing but a number, or a text that somebody who may not open
 * the file never gets. A new row needs a second pair of eyes, and a test that asks as somebody who may not read the file.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..')
const API = 'apps/platform-api/src'
/** `everyFile` (knowledge/files.ts) sees also what is for named people alone. */
const USE = /\b(?:(?:files:\s*|readFilesAs\(\s*)'platform'|everyFile\()/

const SEES_EVERY_FILE: Record<string, string> = {
  // jobs: nobody waits for their answer
  'company-map/papers/changes/look.ts': 'job: holds the sentences of the company map against the text of today. What it found is shown to whoever may open the document, and the others hear that there is a question (DRF-3)',
  'knowledge/attachments.ts': 'job: makes the files of an email, with the readers of the email',
  'knowledge/connections/removal.ts': 'job: deletes the files of a connection that went',
  'specs/connection-tries/service.ts': 'whether a try with a real account brought its first meeting, mail, chat or folder, and how many: a number for the operator of Nexgile, who is an Owner or Admin there too; neither a name nor a word of a file (SWI-2)',
  'knowledge/copies/compare-job.ts': 'job: compares files; a pair is shown to who reads both',
  'knowledge/documents.ts': 'job: indexes a document of Specs',
  'knowledge/embed/fill.ts': 'job: makes vectors of passages; the search checks its reader',
  'knowledge/ingest.ts': 'job: converts a file',
  'knowledge/languages.ts': 'job: finds the language of a file',
  'knowledge/source-originals.ts': 'job: deletes the copies of a source that keeps the text of its files only',
  'knowledge/owners/look-up.ts': 'job: asks a source who keeps its files; the owner is shown with the file',
  'knowledge/page-corrections.ts': 'job: puts corrected pages into the text',
  'knowledge/personal-data/jobs.ts': 'job: looks for personal data, and ends a hold',
  'knowledge/pictures/apply.ts': 'job: puts picture descriptions into the text',
  'knowledge/pictures/describe-kind.ts': 'end of an agent job: stores its proposals; the job was started by who reads the file',
  'knowledge/purge.ts': 'job: deletes what a deleted file leaves',
  'knowledge/recognise-job.ts': 'job: reads scanned pages',
  'knowledge/reconvert.ts': 'job: converts files again',
  'knowledge/rollback.ts': 'operator: takes a feature back',
  'knowledge/mail/receive.ts': 'stores an email as a file of the person who sent it, who may add files there; it answers whether it took it, and nothing of any file',
  'knowledge/threads/receive.ts': 'saves a thread for a person who may add files there: a free name for the source and how many files there are, for the limits (SRC-13); it answers whether the thread is saved',
  'knowledge/threads/store.ts': 'forgets a thread with its file, or one of which no file came, by its id (SRC-13); nothing of a file is answered',
  'knowledge/recordings/job.ts': 'job: writes recorded meetings down, and deletes the recordings that waited for too long',
  'knowledge/removal/gone.ts': 'job: deletes the files that are gone at their source, by its rule',
  'knowledge/removal/job.ts': 'job: ends the deletion of a file, and looks where its words still stand',
  'knowledge/removal/places.ts': 'job: where the words of a deleted file still stand, by ids',
  'knowledge/states/read.ts': 'job: reads the state of a file from its text',
  'knowledge/sync.ts': 'job: copies files of a source',
  'specs/old-specs/differences.ts': 'OLD-4: how many differences of each kind there are between the code and the old files, and what a rule or document of today says there; the file, its name and its words are read as the person who looks',
  'specs/old-specs/of-point.ts': 'which comparisons have the difference that an open point stands for, by their ids; whether the reader may decide it, and every word of it, is asked for as that reader',
  'specs/old-specs/of-rules.ts': 'which rules of the code an old file says otherwise about, by their ids and the kind of the difference; neither the file nor a word of it',
  'specs/old-specs/rules.ts': 'which rules of the code an old file says otherwise about: ids and hashes, for the work on a comparison and its numbers',
  'specs/old-specs/work.ts': 'end of an agent job: what each compared file cost and which ones wait again, by ids; the comparison shows a file to who reads it',
  'specs/source-changes/job.ts': 'job: finds requirements whose file changed; the list leaves out names and words',
  'specs/source-changes/withdrawn.ts': 'job: tells who looks after a document that files under it were withdrawn, or came back: a number and nothing of the file',
  'knowledge/validity/read.ts': 'job: finds the days a text names; they are shown with the file',
  'specs/source-changes/ending.ts': 'job: tells who looks after a document that something under it ends: a number and nothing of the file',
  'text-search/rebuild.ts': 'job: indexes texts in another language',
  // requests: a number, a yes or no, or the state of a row that is not shown
  'company-map/versions/places.ts': 'whether a file that uses an entry of the company map is there (CMP-7): it is one of the "others", a number for who may write in the map; neither its name nor its id',
  'specs/source-undo.ts': 'keeps the sources that wait with a suggestion for a day, to put the same rows back when its decision is undone (LIV-5); nothing of a file is answered',
  'knowledge/connections/service.ts': 'the states of a connection, by their words there, with counts: for who manages connections',
  'knowledge/connections/store.ts': 'how many files a connection and a source have, for who manages connections',
  'knowledge/files.ts': 'the space in use, and whether a name is taken',
  'knowledge/folders.ts': 'whether a folder is empty, before it is deleted',
  'knowledge/links.ts': 'how many links a target has, for the limit',
  'knowledge/meetings/look.ts': 'job: brings a meeting to a project for a person who may add files there: a free name for the source and how many files there are, for the limits (KNW-6)',
  'knowledge/meetings/store.ts': 'forgets a meeting with its file, or one of which no file came, by its id, and finds the folder where the last meeting of a series is, for the next one (KNW-6); nothing of a file is answered',
  'knowledge/object-class.ts': 'the class of an object whose upload ends; nothing of it is answered',
  'knowledge/originals.ts': 'where the original of a version is; who asks for its bytes was let through to the file before, and jobs convert it',
  'knowledge/passwords.ts': 'gives a file its state back after a password that nobody could use; it was read by who typed it',
  'knowledge/outline/reads.ts': 'deletes what was kept of a file\'s chapters, and which parts an answer or a job read',
  'knowledge/readers/asking.ts': 'which originals a source is asked about, and what it said of who reads them',
  'knowledge/readers/closed.ts': 'the files nobody can read, by name and reason, for who manages connections',
  'knowledge/readers/daily.ts': 'job: reads who may read the files of a source, and closes those that it could not ask about for a day',
  'knowledge/readers/folders.ts': 'deletes empty folders of a source',
  'knowledge/readers/fresh.ts': 'whether the source of a file that its reader may read has to be asked again, with the name of the source',
  'knowledge/readers/now.ts': 'notes which files are to be asked about soon',
  'knowledge/readers/reading.ts': 'stores who reads a file, as its source said',
  'knowledge/readers/store.ts': 'stores the lists of readers and which files have them',
  'knowledge/recordings/store.ts': 'how many recordings of the organisation wait, for the limit: the same number for everyone',
  'knowledge/labels/contents.ts': 'job: takes away what is here of files whose label says not to copy them (SRC-15); the question before counts them for an Owner or Admin',
  'knowledge/labels/store.ts': 'on how many files a label is, for an Owner or Admin, and whether one that is to be deleted is on any (SRC-15): numbers, no file',
  'knowledge/removal/remove.ts': 'a deletion for legal reasons takes every copy of the original that who deletes it reads; the question before counts them',
  'knowledge/removal/report.ts': 'that a file with the same words is there, without its name for who may not read it',
  'knowledge/shared/rule.ts': 'whether a file that something here rests on is not shared with the project any more (SRC-8), by id: the place says that it is not, and nothing of the file',
  'knowledge/sources.ts': 'the size of a source for its Admins, a free name for a new file, and letting a source go',
  'knowledge/sync-withdrawal.ts': 'answers whether deleted originals are deleted here too; the question has a number',
  'knowledge/tree/bringing-back.ts': 'which names are taken where something is brought back, and which of its files are to be read again (KNW-2); who may not open one of them is not told that there is anything to bring back',
  'knowledge/tree/deleting.ts': 'job: deletes for good what was deleted together 30 days ago; a person deletes that way only what the list shows them (KNW-2)',
  'knowledge/tree/deletions.ts': 'whether something that was deleted together holds a file its reader may not open: then they are not told of it (KNW-2)',
  'knowledge/tree/inside.ts': 'how many pages below one its reader may not open, before it is deleted or copied together: a number, no name (KNW-2)',
  'knowledge/tree/store.ts': 'which folders of a place hold something and what stands in one, to see where a page fits (KNW-2); a level is read as the person',
  'knowledge/version-texts.ts': 'keeps the text of a version before it is replaced, for the job of the changes',
  'specs/agent-chat/proposals.ts': 'whether the name of a proposed note is taken',
  'specs/old-system-files/collect.ts': 'what is published of an old system: where the handbook says the same as a rule, and whether the publisher reads all of it; words and names only of the files that they may open',
  'specs/publishing/store.ts': 'how many sources of a spec not everybody reads, before it is published: the same number for everyone',
  'specs/recovery/left-out.ts': 'WHL-6: the ids of the files that a run leaves out, so that its agents are not given them; a file that the person who started it may not open any more is still left out',
  'specs/recovery/source-store.ts': 'takes the words of a file that is refused or deleted out of the long recovery runs, by its id (SOU-1); nothing of a file is answered',
  'specs/recovery/source-view.ts': 'how many files of the project the person who opens a run may not open, and how many of these it read: numbers, no name (SOU-1)',
  'specs/demands/lists.ts': 'holds the files of a list while their sections are read, so that whoever deletes one and this wait for each other only once; neither a name nor a word is taken from them (#2487)',
  'specs/requirement-sources.ts': 'locks the files of sources, so that none is deleted meanwhile',
  'specs/source-changes/rows.ts': 'which places have a source that changed, and how many: the same for everyone, so nobody approves past one; `sourcesFor` leaves the words and names out',
  'specs/source-changes/validity.ts': 'whether a place is asked about because its file ends, the same for everyone; `sourcesFor` leaves the days out',
  'specs/connections/reader.ts': 'whether a file that the person may not open is still there or was deleted, by its id: what is deleted leaves the map, a closed one stays a place without a name (WLK-6)',
  'specs/summaries/sources.ts': 'whether a file that a one-page summary rests on changed or is gone, or is only hidden from the person: a hidden one is a number, no name (PGE-7)',
  'specs/work-items/context-count.ts': 'how much context an item has, the same number for everyone',
  'modules/storage/handlers.ts': 'how many files of the organisation stay at their source, with their size, for its Owners and Admins',
  'standards/routes.ts': 'how many standards a project has, for the limit',
  'studio/comparison/sources.ts': 'whether there is a file with the name of a source, to leave out the quote of one that the person may not open (STU-7)',
}

const uses = (): string[] =>
  [...new Bun.Glob('**/*.ts').scanSync({ cwd: resolve(ROOT, API) })]
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => !path.includes('__tests__/') && USE.test(readFileSync(resolve(ROOT, API, path), 'utf8')))
    .sort()

describe('code that sees every knowledge file', () => {
  test('is listed here with its reason, and each row is still in use', () => {
    expect(uses()).toEqual(Object.keys(SEES_EVERY_FILE).sort())
  })

  test('is only in platform-api', () => {
    const elsewhere = ['packages/*/src/**/*.ts', 'apps/web/src/**/*.ts', 'scripts/*.ts', 'infra/**/*.ts']
      .flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: ROOT })])
      .map((path) => path.replaceAll('\\', '/'))
      .filter((path) => !/(?:^|\/)(?:__tests__|node_modules)\//.test(path) && USE.test(readFileSync(resolve(ROOT, path), 'utf8')))
    expect(elsewhere).toEqual([])
  })

  test('both ways to say it are found, and the word alone is not', () => {
    for (const text of ["{ name: 'x', files: 'platform' }", "tx.readFilesAs('platform', () => 1)", "tx.readFilesAs(\n  'platform',"]) expect([text, USE.test(text)]).toEqual([text, true])
    for (const text of ["files: { userId }", "readFilesAs('nobody', fn)", "app: 'platform'"]) expect([text, USE.test(text)]).toEqual([text, false])
  })
})
