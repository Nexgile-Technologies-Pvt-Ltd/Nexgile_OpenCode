/** SPC-02: the co-editing service never stops platform-api from starting when the database refuses LISTEN. */
import { expect, test } from 'bun:test'
import { fakeDb } from '../../../../test/helpers/fake-db.ts'
import { testConfig } from '../../../config.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { CollabService } from '../service.ts'

test('start() with a database that refuses LISTEN logs specs.collab.listen_failed and resolves', async () => {
  const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
  const service = new CollabService({ db: fakeDb(), config: testConfig().specsCollab, events: { audit: { record: async () => undefined } as never }, logger })
  await service.start()
  expect(
    entries()
      .filter((e) => e.event === 'specs.collab.listen_failed')
      .map((e) => e.channel)
      .sort(),
  ).toEqual(['session_revoked', 'spec_collab', 'spec_collab_awareness', 'spec_collab_rights'])
  await service.close()
})
