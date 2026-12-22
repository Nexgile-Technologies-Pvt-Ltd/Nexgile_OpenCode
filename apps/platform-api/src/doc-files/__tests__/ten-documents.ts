/**
 * Ten made-up documents that a PDF is tried with (SGN-3.2): the three scripts, every kind of block, a hundred pages, and
 * what documents in use bring along (levels left out, words longer than a line, signs that few fonts have).
 */
import type { SpecDocumentKind } from '@nexgile/spec-editor'

export interface MadeUp {
  name: string
  kind: SpecDocumentKind
  language: string
  markdown: string
}

const GERMAN = `# Anforderungen: Bezahlen im Laden

## Einführung

Kundinnen und Kunden bezahlen größere Beträge künftig über die Kasse. Die Straßenbahn-App übernimmt die Prüfung der Rechnungsadresse, bevor die Zahlung ausgelöst wird.

## Anforderung 1: Zahlungsarten

**Als** Kundin **möchte ich** mit Karte bezahlen, **damit** ich kein Bargeld brauche.

### Abnahmekriterien

1. WENN die Karte abgelehnt wird, DANN MUSS das System den Grund auf Deutsch nennen.
2. WENN der Betrag über 1.000 € liegt, DANN MUSS das System nach der PIN fragen.
   - Ausnahme: Geschäftskunden mit Rahmenvertrag
   - Ausnahme: Gutschriften
3. SOLANGE die Verbindung fehlt, MUSS das System die Zahlung zurückstellen.

> Hinweis der Rechtsabteilung: Die Aufbewahrungsfrist beträgt zehn Jahre.

| Zahlungsart | Gebühr | Freigabe |
| :-- | --: | :-: |
| Kreditkarte | 1,4 % | ja |
| Lastschrift | 0,35 € | ja |
| Übersee-Überweisung | 12,00 € | nein |
`

const ARABIC = `# متطلبات الدفع

## مقدمة

يستطيع العميل الدفع بالبطاقة في المتجر، ويجب على النظام حفظ الفاتورة لمدة عشر سنوات.

## المتطلب الأول: طرق الدفع

1. عند رفض البطاقة يجب على النظام ذكر السبب بوضوح.
2. إذا زاد المبلغ عن 1000 ريال يطلب النظام الرقم السري.

- الدفع بالتقسيط
- التحويل المصرفي عبر Stripe version 2.0

| طريقة الدفع | الرسوم |
| --- | --- |
| بطاقة الائتمان | مجاني |
| التحويل | خمسة ريالات |

> ملاحظة: الشروط والأحكام منشورة في الموقع.
`

const JAPANESE = `# 決済の要件

## はじめに

お客様は店舗でカードを使って支払うことができます。システムは請求書を十年間保存しなければなりません。

## 要件1：支払い方法

1. カードが拒否された場合、システムは理由を日本語で表示しなければならない。
2. 金額が一万円を超える場合、暗証番号を求める。

- 分割払い
- 銀行振込（Stripe version 2.0 を使用）

| 支払い方法 | 手数料 |
| --- | --- |
| クレジットカード | 無料 |
| 銀行振込 | 三百円 |

> 注意：利用規約はウェブサイトに掲載されています。
`

const MIXED = `# Checkout in three languages

English first, then **Deutsch: Größenwahn überprüfen**, then العربية مكتوبة من اليمين إلى اليسار, then 日本語の文章.

## Überschrift auf Deutsch

Die Prüfung läuft täglich um 6 Uhr.

## عنوان بالعربية

النص العربي مع رقم الإصدار 3.1 وكلمة checkout في الوسط.

## 日本語の見出し

この段落には「checkout」という英単語が含まれています。

| English | Deutsch | العربية | 日本語 |
| --- | --- | --- | --- |
| Invoice | Rechnung | فاتورة | 請求書 |
| Refund | Rückerstattung | استرداد | 返金 |
`

const DESIGN = `# Design: Billing

## Overview

The service makes invoices and sends them. See [the data model](#data-model) and [the provider](https://example.com/docs?a=1&b=2).

\`\`\`mermaid
flowchart TD
  A[Order paid] --> B{Address known?}
  B -->|yes| C[Make invoice]
  B -->|no| D[Ask the person]
\`\`\`

## Components

\`\`\`component
name: BillingService
responsibility: Makes and sends the invoices.
interfaces:
  - POST /invoices
  - invoice.sent event
depends_on:
  - Ledger
owner: Payments team
\`\`\`

## Data model

\`\`\`model
name: Invoice
fields:
  - name: id
    type: uuid
  - name: total
    type: decimal(12,2)
    note: Tax included.
\`\`\`

\`\`\`ts
export async function send(invoice: Invoice): Promise<void> {
  if (invoice.total < 0) throw new Error("negative")
}
\`\`\`
`

const TASKS = `# Implementation plan

- [x] 1. Set up the project
  - Create the folders
  - _Requirements: 1.1, 1.2_
- [ ] 2. Build the checkout
  - [x] 2.1 Card form with validation
  - [-] 2.2 Address check
  - [ ]* 2.3 Property tests
- [~] 3. Roll out
`

const columns = (n: number, cell: (i: number) => string) => `| ${Array.from({ length: n }, (_, i) => cell(i + 1)).join(' | ')} |`
const TABLES = `# Tables

## Fits

${columns(3, (i) => `Column ${i}`)}
${columns(3, () => '---')}
${columns(3, (i) => `A longer sentence for cell number ${i}, which goes over more than one line of it.`)}

## Smaller type

${columns(9, (i) => `Column ${i}`)}
${columns(9, () => '---')}
${columns(9, (i) => `Measurement ${i}`)}

## A page of its own

${columns(24, (i) => `Kolumne ${i}`)}
${columns(24, () => '---')}
${columns(24, (i) => `Donaudampfschiff ${i}`)}
`

const LINKS = `# Manual

#### A heading three levels down

###### And one of the last level

Text with ~~struck~~, ==marked==, \`inline code\`, **bold _and italic_** words\\
after a break, a [link up](#manual), one to [nowhere](#not-there), and one that runs a script: [here](javascript:alert(1)).

- one
  - two
    - three
      1. four
      2. five

        A second paragraph of five.

***

> Outside
>
> > Inside
> >
> > - with a list

![A missing picture](https://elsewhere.example/p.png)

<details>kept as it is</details>

    indented code
`

const ODD = `# Odd things

##

A key: ${'0123456789abcdef'.repeat(12)} and an address https://example.com/${'a-long-path/'.repeat(14)}end.

\`\`\`
${'x'.repeat(240)}
\tcode with a tab, a quote " and a backslash \\ and #hash $dollar *star*
\`\`\`

Signs: ☐ ☑ ✓ → ≤ ≠ ∑ € № ½ “quotes” ‘single’ … and 🛡️ 🚀 👩‍💻 \\#not-code \\$x\\$ @someone <br>

| a | b |
| --- | --- |
| ${'W'.repeat(80)} | #let x = 1 |
|  | ] ) } |
`

/** About a hundred pages of A4. */
function long(): string {
  const words = 'the system shall record each payment with its amount currency time and the person who approved it so that a later check can follow every step from the order to the invoice'.split(' ')
  const sentence = (n: number) => `${Array.from({ length: 28 }, (_, i) => words[(n * 7 + i * (1 + (n % 5))) % words.length]).join(' ')}.`
  const parts = ['# The long one']
  for (let chapter = 1; chapter <= 48; chapter++) {
    parts.push(`## Chapter ${chapter}`)
    for (let section = 1; section <= 5; section++) {
      const n = chapter * 10 + section
      parts.push(`### Requirement ${chapter}.${section}`, `${sentence(n)} ${sentence(n + 1)} See [chapter ${(chapter % 48) + 1}](#chapter-${(chapter % 48) + 1}).`, `1. WHEN ${sentence(n + 2)}\n2. IF ${sentence(n + 3)}\n3. WHILE ${sentence(n + 4)}`, `**Note.** ${sentence(n + 5)} ${sentence(n + 6)}`)
    }
    parts.push(`| Id | What | Limit |\n| --- | --- | --: |\n${Array.from({ length: 6 }, (_, i) => `| R-${chapter}-${i} | ${sentence(chapter + i).slice(0, 90)} | ${i * 25} |`).join('\n')}`)
  }
  return `${parts.join('\n\n')}\n`
}

export const TEN_DOCUMENTS: readonly MadeUp[] = [
  { name: 'German', kind: 'requirements', language: 'de-DE', markdown: GERMAN },
  { name: 'Arabic', kind: 'requirements', language: 'ar-SA', markdown: ARABIC },
  { name: 'Japanese', kind: 'requirements', language: 'ja-JP', markdown: JAPANESE },
  { name: 'Three languages', kind: 'design', language: 'en-US', markdown: MIXED },
  { name: 'Design blocks and a diagram', kind: 'design', language: 'en-US', markdown: DESIGN },
  { name: 'Tasks', kind: 'tasks', language: 'en-US', markdown: TASKS },
  { name: 'Wide tables', kind: 'design', language: 'en-US', markdown: TABLES },
  { name: 'Links, levels and lists', kind: 'design', language: 'en-US', markdown: LINKS },
  { name: 'Odd things', kind: 'design', language: 'en-US', markdown: ODD },
  { name: 'A hundred pages', kind: 'design', language: 'en-US', markdown: long() },
]
