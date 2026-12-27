/**
 * DOC-7: what the published schemas of the API (`@nexgile/platform-client`, which the browser loads and which imports nothing) say of a
 * specification's folders is what the rules (`@nexgile/spec-model/spec-contents`) keep to. The two are written down twice, so this test compares them.
 */
import { describe, expect, test } from 'bun:test'
import { CONTENTS_DOCUMENTS, CONTENTS_REFUSALS, SPEC_CONTENTS_LIMITS } from '@nexgile/platform-client'
import {
  CONTENTS_DOCUMENT_KINDS,
  CONTENTS_MOVE_REFUSALS,
  MAX_SPEC_FOLDERS_PER_PROJECT,
  SPEC_FOLDER_DESCRIPTION_MAX_CHARS,
  SPEC_FOLDER_MAX_DEPTH,
  SPEC_FOLDER_NAME_MAX_CHARS,
} from '@nexgile/spec-model/spec-contents'

describe('the folders of a specification', () => {
  test('the limits of the API are the limits of the rules', () => {
    expect({
      depth: SPEC_CONTENTS_LIMITS.depth,
      folders: SPEC_CONTENTS_LIMITS.folders,
      nameChars: SPEC_CONTENTS_LIMITS.nameChars,
      descriptionChars: SPEC_CONTENTS_LIMITS.descriptionChars,
    }).toEqual({
      depth: SPEC_FOLDER_MAX_DEPTH,
      folders: MAX_SPEC_FOLDERS_PER_PROJECT,
      nameChars: SPEC_FOLDER_NAME_MAX_CHARS,
      descriptionChars: SPEC_FOLDER_DESCRIPTION_MAX_CHARS,
    })
  })

  test('the same documents go into a folder', () => {
    expect([...CONTENTS_DOCUMENTS]).toEqual([...CONTENTS_DOCUMENT_KINDS])
  })

  test('a refusal of the rules is a reason of the API, or an answer of its own', () => {
    // a folder or spec that is not there answers 404, a name that is taken 409 `name_taken`
    const ownAnswers = ['not_found', 'name_taken']
    expect(CONTENTS_MOVE_REFUSALS.filter((reason) => !ownAnswers.includes(reason)).sort()).toEqual([...CONTENTS_REFUSALS].sort())
  })
})
