import { expect, test } from 'bun:test'
import { EXTENSIONS, FOLDER_PATH_MAX_PARTS } from '@nexgile/document-systems/file-names'
import { KNOWLEDGE_EXTENSIONS, KNOWLEDGE_FOLDER_PATH_MAX_PARTS } from '@nexgile/platform-client'

/** The readers of the document systems are a package that knows nothing of Specs (#2001), so what both have to say in the same way stands there twice. */
test('a document system takes the types of files that people can add by hand, and folders just as deep', () => {
  expect(EXTENSIONS).toEqual(KNOWLEDGE_EXTENSIONS)
  expect(FOLDER_PATH_MAX_PARTS).toBe(KNOWLEDGE_FOLDER_PATH_MAX_PARTS)
})
