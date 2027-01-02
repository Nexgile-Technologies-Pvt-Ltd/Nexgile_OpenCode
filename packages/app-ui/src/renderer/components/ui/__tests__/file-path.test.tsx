import { describe, expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { FileName, FilePath, partsOfName } from '../file-path'

/** The parts of a drawn path: what stands in each, and whether it gives way when there is no room */
const parts = (path: string) => [...renderToStaticMarkup(<FilePath path={path} />).matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)]
  .map(([, classes, text]) => ({ text, givesWay: !classes!.split(' ').includes('shrink-0') }))

describe('FileName', () => {
  it('parts a long name between two words, so that its number and its ending stay', () => {
    expect(partsOfName('payment-service-integration-tests-for-the-european-market-121.ts')).toEqual({ head: 'payment-service-integration-tests-for-the-european', tail: '-market-121.ts' })
    expect(partsOfName('CustomerInvoiceReconciliationServiceImpl.java')).toEqual({ head: 'CustomerInvoiceReconciliationService', tail: 'Impl.java' })
    expect(partsOfName('zahlungsabwicklungsschnittstellenpruefung')).toEqual({ head: 'zahlungsabwicklungsschnittste', tail: 'llenpruefung' })
  })

  it('leaves a short name whole, and one in Arabic, whose letters join', () => {
    for (const name of ['README.md', 'kasse-131.ts', 'خدمة الدفع والفواتير للعملاء في الخارج 3.md']) expect(partsOfName(name)).toBeNull()
  })

  it('loses nothing, wherever the spaces stand and whatever the letters are', () => {
    for (const name of ['Why is the invoice page slow? 40.md', 'a  b  c  d  e  f  g  h  i  j  k  l  m  n', '😀'.repeat(30), '海外のお客様向けの請求書照合サービスと支払い確認の一覧表.xlsx', ' '.repeat(40)]) {
      const parts = partsOfName(name)
      if (!parts) continue
      expect(parts.head + parts.tail).toBe(name)
      expect(/\s$/.test(parts.head) || /^\s/.test(parts.tail)).toBe(false)
    }
    expect(renderToStaticMarkup(<FileName name="payment-service-integration-tests-121.ts" />).replace(/<[^>]*>/g, '')).toBe('payment-service-integration-tests-121.ts')
  })
})

describe('FilePath', () => {
  it('cuts the folder and keeps the name of the file, which tells two files of a service apart', () => {
    expect(parts('ts-cancel-service/src/main/java/cancel/service/CancelServiceImpl.java')).toEqual([
      { text: 'ts-cancel-service/src/main/java/cancel/service/', givesWay: true },
      { text: 'CancelServiceImpl.java', givesWay: false },
    ])
    expect(parts('C:\\work\\app\\main.ts')).toEqual([{ text: 'C:\\work\\app\\', givesWay: true }, { text: 'main.ts', givesWay: false }])
  })

  it('a file in the top folder is its name alone, and the whole path is in the tooltip', () => {
    expect(parts('README.md')).toEqual([{ text: 'README.md', givesWay: true }])
    expect(renderToStaticMarkup(<FilePath path="docs/a.md" title="/data/docs/a.md" />)).toContain('title="/data/docs/a.md"')
  })
})
