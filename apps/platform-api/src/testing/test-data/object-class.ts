/**
 * PLT-17's object classes of test data (OLD-8):
 *
 * - `test_data_upload`: a file that a person uploads to make a set of test data from it. It may hold the data of real people, so nobody
 *   can download it, and it is deleted as soon as the set is kept or deleted; storage deletes it after a day whatever happened.
 * - `test_data`: the finished rows of a table. The set they belong to is what the audit log speaks of.
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'
import { TEST_DATA_LIMITS } from '@nexgile/platform-client'
import type { ObjectClassSpec, ObjectRow } from '../../modules/storage/classes.ts'

export const TEST_DATA_UPLOAD_CLASS = 'test_data_upload'
export const TEST_DATA_CLASS = 'test_data'
export const TEST_DATA_CONTENT_TYPE = 'text/csv'
export const WORK_JOB = 'specs.test_data.work'
/** A run that fails for another reason than the files is tried again. */
export const WORK_ATTEMPTS = 3

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error(`${WORK_JOB} is enqueued in the transaction of its change only`)
    },
  }),
)

/** Asks for the work on a set in the state it has now; `version` is the one of that state, so an old job finds nothing to do. */
export async function askForWork(tx: OrgTx | Tx, orgId: string, setId: string, version: number): Promise<void> {
  await IN_TX.enqueue({ kind: WORK_JOB, orgId, payload: { orgId, setId, version }, dedupeKey: `${WORK_JOB}:${setId}:${version}`, maxAttempts: WORK_ATTEMPTS }, tx as Tx & { orgId?: string })
}

/** A file is there; with the last one of a set its reading starts. */
async function uploaded(tx: OrgTx | Tx, object: ObjectRow): Promise<void> {
  if (!object.orgId) return
  // the set first and locked: two files that arrive at once must not each wait for the other
  const [set] = await tx.named('test_data.upload_set')<{ id: string }>`
    select s.id from test_data_sets s where s.org_id = ${object.orgId} and s.state = 'uploading'
      and exists (select 1 from test_data_files f where f.org_id = s.org_id and f.set_id = s.id and f.object_id = ${object.id}) for update`
  if (!set) return
  await tx.named('test_data.uploaded')`update test_data_files set arrived_at = ${object.readyAt ?? new Date()} where org_id = ${object.orgId} and set_id = ${set.id} and object_id = ${object.id}`
  const [ready] = await tx.named('test_data.all_uploaded')<{ version: number }>`
    update test_data_sets s set state = 'reading', version = version + 1, updated_at = ${object.readyAt ?? new Date()} where s.org_id = ${object.orgId} and s.id = ${set.id}
      and not exists (select 1 from test_data_files f where f.org_id = s.org_id and f.set_id = s.id and f.arrived_at is null) returning version`
  if (ready) await askForWork(tx, object.orgId, set.id, ready.version)
}

/** A file did not come as it was announced, or not at all: the set fails, and the sweep deletes the files that did come. */
async function rejected(tx: OrgTx | Tx, object: ObjectRow): Promise<void> {
  if (!object.orgId) return
  const now = new Date()
  // storage gave up waiting for the bytes, or for their check
  const isLost = object.state === 'deleting' || object.rejectReason === 'verify_timeout'
  await tx.named('test_data.upload_rejected')`
    update test_data_sets s set state = 'failed', failure = ${isLost ? 'upload_stopped' : 'upload_rejected'},
      failed_table = f.name, files_until = ${now}, version = version + 1, updated_at = ${now}
    from test_data_files f where f.org_id = s.org_id and f.set_id = s.id and f.object_id = ${object.id} and s.org_id = ${object.orgId} and s.state = 'uploading'`
}

export const TEST_DATA_UPLOAD_OBJECT_CLASS: ObjectClassSpec = {
  // of the two, the bucket that keeps no earlier version and has no copy in another region
  bucket: 'exports',
  owner: 'OLD-8',
  maxBytes: TEST_DATA_LIMITS.bytes,
  contentTypes: [TEST_DATA_CONTENT_TYPE],
  uploadedBy: 'browser',
  retentionDays: 1,
  countsTowardQuota: false,
  canRead: async () => false,
  onReady: uploaded,
  onRejected: rejected,
}

export const TEST_DATA_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'OLD-8',
  // stand-ins can be longer than what they stand for, and every quote in a cell is written twice
  maxBytes: 4 * TEST_DATA_LIMITS.bytes,
  contentTypes: [TEST_DATA_CONTENT_TYPE],
  uploadedBy: 'server',
  retentionDays: null,
  countsTowardQuota: true,
  partOfAnother: true,
  // read through the set, which knows who may use it
  canRead: async () => false,
}
