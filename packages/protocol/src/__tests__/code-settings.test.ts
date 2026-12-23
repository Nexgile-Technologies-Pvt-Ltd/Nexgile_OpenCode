import { describe, expect, test } from 'bun:test'
import { checkCodeSettingsRequest, CodeIndexRequestError } from '../index'

describe('codeGraph:settingTables', () => {
  test('takes a connected repository, and nothing else', () => {
    expect(checkCodeSettingsRequest({ repository: 'acme/app', hidden: [1] }, ['acme/app', 'acme/billing'])).toStrictEqual({ repository: 'acme/app' })
    for (const raw of [{ repository: 'acme/other' }, { repository: 'ACME/app' }, {}, null, 'acme/app', [{ repository: 'acme/app' }]]) {
      expect(() => checkCodeSettingsRequest(raw, ['acme/app', 'acme/billing'])).toThrow(CodeIndexRequestError)
    }
  })
})
