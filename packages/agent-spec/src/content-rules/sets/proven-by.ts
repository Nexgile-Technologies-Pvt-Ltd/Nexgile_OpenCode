/** The tests of Nexgile OpenCode that show what the program does for every agent, whatever the rules say. `sets.test.ts` looks that each one is there. */
const RUNTIME = 'packages/agent-runtime/src'

export const PROVEN_BY = {
  /** Every rule for texts of a set, with its examples and the real checks. */
  texts: { file: `${RUNTIME}/content-checks/alone/__tests__/sets.test.ts`, name: 'all its examples are right' },
  /** The area of a Runtime that keeps its record too short, or for ever, is named. */
  days: { file: 'packages/agent-spec/src/content-rules/__tests__/sets.test.ts', name: 'the days of a record: an area that keeps it too short, or for ever, is named' },
  judgesAGroup: { file: 'apps/agent-runtime/src/__tests__/judges-a-group.integration.ts', name: 'reaches the person, and the record has a note about it, without its words' },
  groups: { file: 'packages/agent-spec/src/fairness/__tests__/compare.test.ts', name: 'an agent that treats two groups differently is found, and one that does not is not blamed' },
  approvals: { file: `${RUNTIME}/people/__tests__/approvals.integration.ts`, name: 'asked, given and used; the run is told, and every step is in the record' },
  unusual: { file: `${RUNTIME}/people/__tests__/far-above.integration.ts`, name: 'an amount far above all that got their yes before says so, with the highest, the one in the middle and the day of the first' },
  marked: { file: `${RUNTIME}/written-files/__tests__/says-who-wrote-it.integration.ts`, name: 'the mark is in the bytes and in the list, the same for each version, and the same words make no second one' },
  stops: { file: `${RUNTIME}/stops/__tests__/stored-stops.integration.ts`, name: 'stands in the record of its area with who and why, and so does its end; one of the Runtime in every open area' },
  record: { file: `${RUNTIME}/record/__tests__/check.integration.ts`, name: 'passes for a record that nobody touched, before and after a list, and says how much no list covers' },
  forged: { file: `${RUNTIME}/record/__tests__/check.integration.ts`, name: 'find what the chain alone cannot: a run that was written again with right digests' },
  decisions: { file: `${RUNTIME}/telemetry/__tests__/decision.test.ts`, name: 'gets what was decided, the rule, who can look at it again and how to ask for that' },
  once: { file: `${RUNTIME}/gateway/__tests__/attempts.integration.ts`, name: 'twenty times from two workers and ten runs: one call, one amount, one result for all' },
  areas: { file: `${RUNTIME}/store/__tests__/areas.integration.ts`, name: 'no function reaches a row of another area' },
  persons: { file: 'apps/agent-runtime/src/__tests__/sign-in.integration.ts', name: 'a person with an address of the settings has its role, in any case of the letters, and only when the service says that it is verified' },
  releases: { file: `${RUNTIME}/releases/__tests__/tests-of-release.integration.ts`, name: 'a release whose tests are no proof is not activated' },
  found: { file: `${RUNTIME}/record/__tests__/find.integration.ts`, name: 'names the cases with one of the texts, which of them, where it stands, and nothing of the others' },
  /** What a Runtime tells of an area, held against what the rule asks for. */
  facts: { file: 'packages/agent-spec/src/content-rules/__tests__/standards.test.ts', name: 'a number that is not as the rule wants it names its areas, and one of the organisation holds in its place' },
  classes: { file: `${RUNTIME}/classes/__tests__/changes.integration.ts`, name: 'holds when another person has agreed, and not before' },
  roles: { file: 'apps/agent-runtime/src/__tests__/api.integration.ts', name: 'somebody has left: every role of the area goes, also one of the settings, and none of another area' },
  tools: { file: `${RUNTIME}/gateway/__tests__/helpers.integration.ts`, name: 'a tool that only the helper has is refused, and so is one that only the agent has that asked' },
  auditors: { file: 'apps/agent-runtime/src/__tests__/memory.integration.ts', name: 'an auditor reads and changes nothing, and another area knows nothing of it' },
  secondPerson: { file: `${RUNTIME}/gateway/__tests__/gateway.integration.ts`, name: 'who started the run and for whom it happens cannot approve it' },
  settings: { file: `${RUNTIME}/area-settings/__tests__/area-settings.integration.ts`, name: 'the same request ten times at the same moment is one change with one line in the record' },
  signed: { file: `${RUNTIME}/releases/__tests__/releases.integration.ts`, name: 'a key that is gone from the settings counts like a revoked one, and one that comes back is trusted again' },
  testsApart: { file: 'apps/agent-runtime/src/__tests__/test-command.integration.ts', name: 'a system that is not marked as one for tests is never touched' },
  inputs: { file: `${RUNTIME}/triggers/__tests__/events.integration.ts`, name: 'that does not fit is refused, and the operators see the fields and no value' },
  secrets: { file: `${RUNTIME}/secrets/__tests__/area-secrets.integration.ts`, name: 'is encrypted with a key that is not in the database, and a new one is used at once' },
  lines: { file: `${RUNTIME}/http/__tests__/network.test.ts`, name: 'without the certificate of the authority, no key goes to a server that nobody knows' },
  requests: { file: `${RUNTIME}/person-requests/__tests__/whole-way.integration.ts`, name: 'a request to delete goes through every place, and the record has the day it came and the day it was done' },
  whoAsks: { file: `${RUNTIME}/person-requests/__tests__/whole-way.integration.ts`, name: 'nothing is looked for, copied or deleted before somebody wrote down how they know who asks' },
  forgotten: { file: `${RUNTIME}/record/__tests__/deletion.integration.ts`, name: 'is gone from every table, the object store and the engine, and the record still holds' },
} as const
