# Checkout

Customers pay for the books in their cart. The page must work on a phone, and nobody has to make an account first.

## Payment

The customer chooses how to pay. We accept cards, PayPal and an invoice for customers we know.

- A card is charged when the order is placed.
- PayPal opens in a window of its own.
- An invoice is due after 14 days.

The payment page shows the total with the tax. The total never changes after the customer has confirmed it.

### Limits

| Way to pay | Smallest order | Largest order | Who |
| --- | --- | --- | --- |
| Card | 1 EUR | 5,000 EUR | Everyone |
| PayPal | 1 EUR | 2,500 EUR | Everyone |
| Invoice | 20 EUR | 500 EUR | Customers with three paid orders |

An order above the largest amount is refused with a message that names the limit.

## Delivery

1. The customer picks an address or adds one.
2. We show the day the parcel arrives.
3. The customer can choose a shop instead.

> A parcel to an island takes two days more. The page says so before the customer pays.

Orders placed before 14:00 leave the same day. Orders placed on a Sunday leave on Monday.

```ts
const LAST_HOUR = 14
```

## Errors

When the bank does not answer within 30 seconds, we tell the customer that nothing was charged. The cart stays as it was, and the customer can try again.

If the same card is refused three times, we ask for another way to pay.

## Rückgabe

Kundinnen und Kunden können jedes Buch innerhalb von 30 Tagen zurückgeben. Die Rücksendung ist kostenlos.

الدفع آمن ومشفّر، ولا نحتفظ برقم البطاقة.

お支払いは暗号化されます。カード番号は保存しません。

## Open questions

Do we need a paper invoice? Who answers questions about a parcel that is late?
