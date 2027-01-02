import { expect, test } from 'bun:test'
import { isIn, languageOf } from '../languages.ts'

// Words that a real model wrote in this walk, or that people wrote to it
test.each([
  ['`averagePrice([])` gibt jetzt 0 statt NaN zurück; die Tests in `basket.test.js` laufen durch (2 bestanden), und PR #1 ist gegen `main` offen.', 'de'],
  ['Was ist heute in diesem Workstream alles passiert? Bitte in drei Sätzen.', 'de'],
  ['Durchschnittspreis bei leerem Warenkorb auf 0 setzen', 'de'],
  ['`averagePrice` in `basket.js` now returns 0 for an empty basket instead of NaN, with a new test in `basket.test.js`.', 'en'],
  ['Add opening hours to the shop footer', 'en'],
  ['Add Japanese product guide page `site/商品案内.html` with all the prices', 'en'],
  ['商品案内ページを作る', 'ja'],
  ['site/商品案内.html を日本語で作成し、prices.json の全4商品 (cup 10, pot 40) を販売価格付きで掲載しました。node --test とページ内容確認で検証済みです。', 'ja'],
  ['أُضيفت ساعات العمل «Sunday to Thursday, 9:00–17:00» إلى أسفل صفحة `site/index.html`، والتغيير في طلب الدمج PR #3.', 'ar'],
  ['Fix footer', undefined],
] as const)('%p', (text, language) => { expect(languageOf(text)).toBe(language) })

test('a name of two words can be German or English, and never Arabic', () => {
  expect(['de', 'en', 'ja', 'ar'].map(language => isIn(language as 'de', 'Warenkorb reparieren'))).toEqual([true, true, false, false])
  expect(['de', 'en', 'ja', 'ar'].map(language => isIn(language as 'de', 'Den Warenkorb reparieren'))).toEqual([true, false, false, false])
})
