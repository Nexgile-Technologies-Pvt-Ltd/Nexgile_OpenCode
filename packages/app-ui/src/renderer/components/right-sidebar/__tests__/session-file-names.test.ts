import { describe, expect, it } from 'bun:test'
import type { SessionFile } from '../../../../shared/types'
import { filesOfThePerson, sessionFileLabel } from '../session-file-names'

const A = '0ff2214f-997a-4292-ab5f-b3b50ddb5eec'
const B = '91a22463-2347-48ad-95b3-27c0f337bad3'
const files = (...names: string[]): SessionFile[] => names.map(name => ({ name, path: `/s/attachments/${name}`, type: 'file' }))
const shown = (...names: string[]) => filesOfThePerson(files(...names)).map(f => sessionFileLabel(f.name))

describe('the files of a chat', () => {
  it('shows an attachment under the name the person gave it', () => {
    expect(sessionFileLabel(`${A}_每日销售.xlsx`)).toBe('每日销售.xlsx')
    expect(sessionFileLabel(`${A}_每日销售.xlsx.md`)).toBe('每日销售.xlsx.md')
    expect(sessionFileLabel(`${A}_a_b 😀.png`)).toBe('a_b 😀.png')
  })

  it('leaves every other name as it is', () => {
    for (const name of ['plan.md', '规格_1.md', A, `${A}.json`, `${A}_`, `x${A}_y.md`]) expect(sessionFileLabel(name)).toBe(name)
  })

  it('leaves out the preview the app keeps beside a picture, also one with the earlier name', () => {
    expect(shown(`${A}.thumb.png`, `${A}_商品图片.png`, `${B}_thumb.png`, `${B}_logo.png`)).toEqual(['商品图片.png', 'logo.png'])
  })

  it('keeps a picture the person called thumb.png', () => {
    expect(shown(`${A}.thumb.png`, `${A}_thumb.png`, 'thumb.png')).toEqual(['thumb.png', 'thumb.png'])
  })
})
