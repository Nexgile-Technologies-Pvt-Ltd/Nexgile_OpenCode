/**
 * LNG-4: the same made-up shop three times, in `infra/dev/fixtures`: `shop-demo` in English, `laden-demo` with German names
 * and comments, and `shop-ja-demo` with Japanese comments on the English code. The rubric's list of their rules
 * (`SMALL_SHOP_RULES`) says where each is.
 */
import { join } from 'node:path'
import { SMALL_SHOP_RULES } from '@nexgile/spec-model/skills/code-in-other-languages'

export const FIXTURES = join(import.meta.dir, '..', '..', '..', '..', '..', 'infra', 'dev', 'fixtures')

/** What somebody asks about each rule of `SMALL_SHOP_RULES`, in each language. */
const QUESTIONS: Record<string, { en: string; de: string; ja: string }> = {
  'products are listed cheapest first': { en: 'In which order are the products listed?', de: 'In welcher Reihenfolge stehen die Artikel in der Liste?', ja: '商品はどの順に並べるか' },
  'a price is more than nothing': { en: 'Which price may a product have?', de: 'Welchen Preis darf ein Artikel haben?', ja: '価格は正の数か' },
  'more than is in stock is refused': { en: 'What happens when there is not enough stock?', de: 'Was passiert, wenn der Bestand nicht reicht?', ja: '在庫が足りないとき' },
  'a search finds at most 20 products': { en: 'How many products does a search find at most?', de: 'Wie viele Artikel findet die Suche höchstens?', ja: '検索は最大何件か' },
  'a cart holds at most 10 of one product': { en: 'How many of one product may be in the cart?', de: 'Wie viel Stück von einem Artikel dürfen in den Warenkorb?', ja: 'カートに入れられる個数' },
  'the total is at the prices of now': { en: 'How is the total of the cart computed?', de: 'Wie wird die Summe im Warenkorb berechnet?', ja: '合計金額の計算' },
  'only a signed-in customer orders': { en: 'Can a guest place an order?', de: 'Kann ein Gast bestellen?', ja: 'ゲストは注文できるか' },
  'an order is never charged twice': { en: 'Can an order be charged twice?', de: 'Wird eine Bestellung doppelt abgebucht?', ja: '二重請求にならないか' },
  'a refused card is said as such': { en: 'What happens when the card is declined?', de: 'Was passiert, wenn die Karte abgelehnt wird?', ja: 'カードが拒否されたら' },
  'an address has one account': { en: 'Can two customers use the same address?', de: 'Darf es eine Adresse zweimal geben?', ja: '同じメールアドレスは使えるか' },
  'a password has at least 12 characters': { en: 'How long must a password be?', de: 'Wie viele Zeichen hat ein Kennwort?', ja: 'パスワードは何文字以上か' },
  'signing up does not wait for the welcome mail': { en: 'What if the welcome mail cannot be sent?', de: 'Was, wenn die Begrüßungsmail nicht hinausgeht?', ja: '歓迎メールを送れないとき' },
  'a session ends after 30 minutes': { en: 'When does a session end?', de: 'Wann endet eine Sitzung?', ja: 'セッションはいつ切れるか' },
}

/** The rules the three shops share, each with the questions about it. */
export const SHOP_RULES = SMALL_SHOP_RULES.filter(r => !r.germanOnly).map(r => ({ ...r, ...QUESTIONS[r.rule]! }))

/** `KUNDNR`, the customer number, a column of the table `KUNDE` in `laden-demo`. */
export const CUSTOMER_NUMBER = { file: 'db/tabellen.sql', line: 2, name: 'KUNDNR', en: 'customer number' } as const
