/** What a release says about itself. These are the words that are signed. */
import { z } from 'zod'
import { IdSchema, PersonSchema, VersionSchema } from '../schema/index.ts'

export const STATEMENT_TYPE = 'application/vnd.nexgile.agent-release+json'

const Digest = z.string().regex(/^[0-9a-f]{64}$/)

export const StatementSchema = z.strictObject({
  name: IdSchema.describe('The name of the package.'),
  version: VersionSchema,
  digest: Digest.describe('The digest of its files (digestPackage).'),
  format: z.string().describe('The version of the format of the package, such as "nexgile.agents/v1".'),
  time: z.iso.datetime().describe('When it was released. The signer says so, and nobody else can check it.'),
  test_report: z.strictObject({ digest: Digest.describe('The SHA-256 of the test report.') }).nullable(),
  released_by: PersonSchema.describe('Who released it, such as "person:mia@acme.test".'),
})
export type Statement = z.infer<typeof StatementSchema>
