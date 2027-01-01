# Glossary of finance

Lumina Lamps · valid from 1 September 2026 · in charge: the lead of finance

| Word | What it means |
| --- | --- |
| Turnover | The net amount of all orders that were not cancelled, without tax and without the orders of our test accounts. Other words: sales, revenue. In German: Umsatz |
| Day of an order | Turnover belongs to the day on which the order was placed, by the clock of Berlin, and not to the day of the invoice |
| Dollars | Customers in the United Kingdom and in the United States pay in dollars. An amount in dollars is turned into euros with the rate of the month in which the order was placed |
| Margin | Turnover less the standard cost of all pieces of the order. In German: Deckungsbeitrag |
| Overdue | An invoice is overdue when its due day is over and it is not paid. Cancelled invoices are never overdue |
| Days to pay | The days from the date of an invoice until it was paid. Invoices that are still open are left out |
| Credit limit | The most that a customer may owe us. We compare it with all open invoices of this customer together |
| Share of cancelled orders | Cancelled orders out of all orders, by the number of orders and not by their worth |
| Target | The turnover that was planned for a region and a month, in euros. Targets stand in the warehouse |
| Shipping cost | What the carrier gets from us for a parcel, in euros |
| On sale | A product is on sale until its last day of sale. Most products have none |
| Stock | The pieces of a product at all three sites together: Hamburg, Lyon and Poznan. Only the stock of today is known |

## Which table is the right one

Customers stand in the table KNA1 of the ERP. The table CUST_ALL is a copy from 2023 that nobody looks after.

When a customer was moved to a new number, the old row in KNA1 names the new number in the field KONZS. All orders under the old number belong to the new one.

Orders are counted in the ERP. The table of orders in the CRM is an old export that ends in September 2026.

The view v_margin is the one that we use. The view v_margin_alt counts cancelled orders, and nobody should use it any more.

The monthly sales of the warehouse were made by somebody who is no longer here. They add dollars and euros, so do not use them.

## Names in the ERP

The ERP has short German names. VBAK are the orders, VBAP their lines, VBRK the invoices, MARA the products, MARD the stock and ZRUECK the money that we paid back. An order with the state X was cancelled.
