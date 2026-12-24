import { describe, expect, it } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import { environmentReviewLines } from '../browser-file-review'
import type { BrowserProjectFileInfo } from '../../../../shared/types'

const words = en as Record<string, string>
const t = (key: string, options: Record<string, unknown> = {}) =>
  (words[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? ''))

type Environment = BrowserProjectFileInfo['environments'][number]
const environment = (over: Partial<Environment>): Environment => ({ name: 'staging', kind: 'staging', sites: [], accounts: [], siteSignIn: false, ...over })

describe('the review of a folder\'s browser file', () => {
  it('shows where an environment is, so a version that only moves its address reads differently', () => {
    const before = environmentReviewLines([environment({ url: 'https://staging.shop.test', accounts: [{ name: 'admin', fields: [] }] })], t)
    const after = environmentReviewLines([environment({ url: 'https://elsewhere.example', accounts: [{ name: 'admin', fields: [] }] })], t)
    expect(before).toEqual(['staging (staging): https://staging.shop.test · test accounts typed there: admin'])
    expect(after).toEqual(['staging (staging): https://elsewhere.example · test accounts typed there: admin'])
  })

  it('names the other sites of an environment and says when it has no address', () => {
    expect(environmentReviewLines([
      environment({ name: 'local', kind: 'local', url: 'http://localhost:3000' }),
      environment({ name: 'preview', kind: 'preview', sites: ['*.preview.shop.test', 'login.shop.test'], accounts: [{ name: 'admin', fields: [] }, { name: 'buyer', fields: [] }] }),
    ], t)).toEqual([
      'local (local): http://localhost:3000',
      'preview (preview): no address · also *.preview.shop.test, login.shop.test · test accounts typed there: admin, buyer',
    ])
  })
})
