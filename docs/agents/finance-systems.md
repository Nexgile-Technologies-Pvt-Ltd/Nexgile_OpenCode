# Systems for finance and orders

This page says how an administrator connects each system for finance and orders of the [ready connections](ready-connections.md), what a package can do there, and what the system does not say by itself. All of them were tried with [made-up copies](made-up-apps.md) only. The checks with real accounts are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

## What holds for all of them

- **An amount is a text and never a computer number**, with the places of its currency: `"1250.00"` in euros, `"1250"` in yen, `"1250.500"` in dinars. Nothing is rounded. An amount with more places than its currency has is refused before anything leaves.
- **An amount that goes to several**, such as an invoice for three cost centres, is split by code: all parts together are exactly the amount, so the system takes the booking. [100 euros go to three, and no cent is missing](share-an-amount.md) says how, also for an agent.
- **A number with zeros in front of it stays as it is.** The material `000000000000004711` and the material `4711` are two names, and a package gets the one that the system has.
- **Nothing is posted twice.** Each action asks the system first whether it was done already, or sends the number of its attempt. When an answer gets lost, the Runtime looks for what was made and does not make it again.
- **A refund is never more than what is left of the payment.** The Runtime reads the payment right before, and refuses more than is left, another currency and a payment whose money was never taken. When two refunds of one payment go out at the same moment, the system refuses the one that is too much.
- **Whoever posts is the account of the connection.** So give the agents an account of their own. Which person approved a step stands in the [record](record.md) of the run.

## SAP S/4HANA

```yaml
erp:
  kind: app
  settings:
    app: sap-s4hana
    sign_in: key
    fields:
      host: my000000-api.s4hana.ondemand.com               # without https://. An own system with its port: erp.acme.example:44300
      client: "100"                                         # in the public cloud it is 100
      user: NEXGILE_AGENTS
  secret: { env: SAP_PASSWORD }
```

**Signing in.** With a user that is only for this connection, and its password. SAP tells nobody whose account a call has. So the user stands in the settings, and the connection works once SAP has shown it the list of the service for business partners. This service has to be on, also for agents that need other ones only.

**In SAP S/4HANA Cloud Public Edition**, an administrator does this in the apps of the group "Communication Management":

1. "Maintain Communication Users": make a user with a password, such as `NEXGILE_AGENTS`.
2. "Communication Systems": make a system for the Runtime, and add this user under "Users for Inbound Communication". It needs no address of the Runtime, because only the Runtime calls.
3. "Communication Arrangements": make one for each row below that the agents need, with this system and this user. The arrangement shows the address for the setting `host`. It is the one with `-api` in its name, not the one where people sign in.

**In an own system** (S/4HANA on premise, or in the private cloud), an administrator adds each service in the transaction `/IWFND/MAINT_SERVICE`, and the new one for orders to suppliers in `/IWFND/V4_ADMIN`. The user is a system user with a role for these services and with the authorisations of a colleague who does the same work by hand.

| What the agents do | Service | Arrangement in the public cloud |
| --- | --- | --- |
| Business partners, and the test of every connection | `API_BUSINESS_PARTNER` | `SAP_COM_0008` |
| Orders to suppliers | `API_PURCHASEORDER_2`. A system without it is asked with `API_PURCHASEORDER_PROCESS_SRV`, which SAP takes away one day | `SAP_COM_0053` |
| Goods movements | `API_MATERIAL_DOCUMENT_SRV` | `SAP_COM_0108` |
| Stock | `API_MATERIAL_STOCK_SRV` | See its page at [api.sap.com](https://api.sap.com/api/API_MATERIAL_STOCK_SRV/overview) |
| Invoices of suppliers | `API_SUPPLIERINVOICE_PROCESS_SRV` | `SAP_COM_0057` |
| Orders of customers | `API_SALES_ORDER_SRV` | `SAP_COM_0109` |
| Invoices to customers, also as a file | `API_BILLING_DOCUMENT_SRV` | `SAP_COM_0120` |

A service that is not switched on, or not given to the user, answers "not allowed", and the step names it.

**Older systems** (ECC, R/3) do not have these services. The connection works with them when something in front of the system offers the same ones, for example SAP Integration Suite. Write the address of that one into `host`, with its path when it has one.

**Invoices of suppliers**

- **"Post an invoice of a supplier" asks first** whether this supplier has an invoice with this number. SAP posts the same invoice a second time without a word, unless the check for doubled invoices is on for the supplier. When there is one, nothing is made, and the step names it. For a supplier that starts anew with the same numbers each year, say `allowSameNumber: true`: then it is the same invoice only when the day and the amount are the same too.
- **Compare it with its order before you post it.** "Read an order to a supplier" gives the price, the quantity and the unit for each item, and "Find goods movements" gives what has arrived. In a [guard](expressions.md) or a [decision table](decision-tables.md), a package says what fits. For what does not fit, it has two ways: "Park an invoice" enters it without posting it, so somebody looks at it in SAP. "Post an invoice" with `paymentBlock` posts it, and nobody pays it.
- **What does not add up is refused by SAP**, to the cent: the lines, the accounts and the tax together are the amount of the invoice. The step says how much is missing.
- **"Release a blocked invoice"** takes away only a block that the check of invoices in SAP has set itself, for example because the price is higher than in the order. For any other block SAP says no, and the step says so. **A field of a posted invoice cannot be changed here**, not even its payment block, because SAP has no such service.
- **"Cancel an invoice" posts a second one** that takes the first one back. Both stay in the books. It can go into another period, with `postedOn`, when the one of the invoice is closed.

**Goods**

- "Post that goods have arrived" needs the number of the delivery note. With it, an item of an order is posted once for each delivery note, also when two agents get the same note.
- More than was ordered is refused by SAP, unless the order allows more.
- "Cancel a goods movement" posts a second one, `102` for `101`. A movement is cancelled once.

**Orders of customers**

- The prices, the taxes and the number come from SAP. A line says the material, the quantity and its unit.
- When the customer has an order with the same number of their own (`customerOrder`), nothing is made, and the step names the order. For a customer who orders with one number several times, say `allowDouble: true`.
- To change an order, a step can carry the version that it has read. When a colleague was faster, nothing is changed.

**What to know**

- **SAP minds capitals in a name.** `muster` does not find `Muster`. The search term does not, because SAP keeps it in capitals.
- A day that nobody has entered is empty, also where SAP writes `00000000`.
- "Read a business partner" gives mail addresses, phone numbers and bank accounts. Those can be the ones of a person: leave the action out when the agents do not need it, or [hide them from the model](personal-data.md).
- **Before a change the Runtime asks for a token**, which belongs to this user and ends after some time without use. When it has run out between a read and a change, the Runtime gets a new one and sends the change once more. SAP did nothing the first time.
- **Starts** ask every five minutes which orders to suppliers or orders of customers have a newer time of change. An order that somebody changes twice starts the workflow twice.
- **Material, customers and prices are not made here**, and nothing is paid. The payment run stays in SAP.

## Stripe

```yaml
payments:
  kind: app
  settings:
    app: stripe
    sign_in: key
    fields: { account: acct_1MadeUpAcme0000 }     # Settings, Business, Account details
  secret: { env: STRIPE_KEY }
  events: { secret: { env: STRIPE_EVENTS } }   # only to hear of things at once, see "Starts"
```

**Signing in.** With a restricted key (`rk_…`) that an administrator makes at [dashboard.stripe.com/apikeys](https://dashboard.stripe.com/apikeys), with these permissions and no other ones:

| What the agents do | Permission |
| --- | --- |
| Find and read payments and refunds, and the test of every connection | Charges and refunds: read |
| Refund, cancel a refund, write a note on a payment | Charges and refunds: write |
| Find and read customers | Customers: read |
| Make, change and delete customers | Customers: write |
| Start a workflow when something happens | Events: read |

A key of a sandbox (`rk_test_…`) works in the same way, with the number of the sandbox. Stripe does not tell such a key whose account it opens, so the number of the account stands in the settings and is shown on the page of the connection. **A key that may do everything (`sk_…`) works too. Do not use one:** it could also pay out money.

**Payments and refunds**

- **What Stripe calls a charge (`ch_…`) is a payment here.** A shop often keeps the number of the payment intent (`pi_…`). Every action takes both.
- **`left` says what can still be refunded.** It is what was really taken, without what went back. A payment that is only reserved has nothing left, and its state is `not_taken`.
- **A refund is made once**, also when its answer gets lost and the Runtime asks again days later. Stripe forgets the key of a call after a day, so the Runtime writes the same key into the refund (`nexgile_key` in the metadata) and looks for it first.
- **When a colleague was faster, nothing is refunded.** A refund can carry the version of the payment that an earlier step has read. When somebody has refunded or changed something in between, for example while an approval was waiting, the step says so.
- **`state` of a refund:** `done` means that the money is on its way, and it can take a week until the customer has it. `pending` means that your balance at Stripe is too low for now. `needs_customer` means that Stripe has written to the customer, because the way of paying takes no refund. Give the address with `askAt`.
- **A refund can fail days later**, for example because a card was closed. The start "A refund has failed" tells you, and then somebody has to pay the customer in another way.
- **A refund to a card cannot be taken back here.** Stripe allows that in its Dashboard only, for some minutes. Only a refund that waits for the customer can be cancelled.
- **A disputed payment is not refunded.** The bank has taken the money back already, and Stripe refuses a refund beside it.
- For a payment of which a shop took only a part, with a version of the API from before 31 March 2025, Stripe counts the rest as refunded. Then `left` is less than what could be refunded. Refund the rest in the Dashboard.

**Amounts** are written with the places of their currency, and the Runtime counts them as Stripe does: a yen has no coins, and a dinar has three places, of which the last one has to be 0.

**What to know**

- **The search of Stripe is about a minute behind.** Customers by their mail address, and payments by customer, number and day, are found at once. Everything else goes to the search. Stripe has none for accounts in India.
- **Stripe takes a second customer with the same address without a word.** Look for the customer first.
- "Delete a customer" cannot be undone, and ends what the customer has subscribed to.
- Stripe has no versions of its own. The Runtime makes one from everything that it shows of a payment or a customer.
- **Not here:** taking money, subscriptions, invoices, payouts, and accounts that work for other ones (Connect).

**Starts.** "A payment has come in", "A refund has failed" and "A customer disputes a payment" ask Stripe every five minutes. To hear of it at once, add an endpoint at [dashboard.stripe.com/webhooks](https://dashboard.stripe.com/webhooks) with the address that the page of the connection shows and these events: `charge.succeeded`, `charge.captured`, `refund.failed` and `charge.dispute.created`. Put its signing secret (`whsec_…`) into the part `events` of the connection. The Runtime reads the event itself from Stripe, so it does not matter which version of the API the endpoint has.

## Shopify

```yaml
shop:
  kind: app
  settings:
    app: shopify
    sign_in: { program: { client_id: the-client-id } }   # or key, with the token of an app that was made in the shop before 2026
    fields: { shop: acme-outdoor }                 # https://acme-outdoor.myshopify.com, also when customers see another address
  secret: { env: SHOPIFY_SECRET }
  events: { secret: { env: SHOPIFY_EVENTS } }      # only to hear of things at once, see "Starts"
```

**Signing in.** An app of your own company signs in as a program:

1. Make an app in the [Dev Dashboard](https://dev.shopify.com/dashboard) of the organisation to which the shop belongs. Give it only the access scopes from the table.
2. Install it in the shop.
3. The client id goes into the settings, and the client secret is the secret of the connection. The Runtime gets a token with them, and another one each day.

An app that somebody made in the admin of the shop before 2026 has one token that stays (`shpat_…`). It works too, with `sign_in: key`. New ones cannot be made there any more.

| What the agents do | Access scope |
| --- | --- |
| Find and read orders and refunds, work out a refund, start a workflow when something happens | `read_orders` |
| Change and cancel an order, refund it | `write_orders` |
| Find goods | `read_products`, `read_inventory` |
| Read the stock, or change it | `read_products` and `read_inventory`, or `write_inventory` |
| Find locations | `read_locations` |
| See who has ordered, with name, address and mail | `read_customers`, and the access to [protected customer data](https://shopify.dev/docs/apps/launch/protected-customer-data) |
| Orders that are older than 60 days | `read_all_orders`, which Shopify has to allow |

**Without the access to customers, everything else still works.** An order then has no name and no address, and the answer says why. For a refund nobody needs them.

**Orders and refunds**

- **A customer knows the name of an order (`#1001`), and everything else takes its number at Shopify** (`5412345678901`). "Find orders" gives the number for the name.
- **`left` says what can still be refunded**, in the currency in which the customer has paid. **A refund that is still on its way counts.** Shopify itself counts it only when the bank has answered, so its own page can show more for a moment.
- **A refund is made once**, also when its answer gets lost and the Runtime asks again days later. Shopify forgets the key of a call after a day, so the Runtime writes it at the end of the note of the refund (`[nexgile_key …]`) and looks for it first. Only the people of the shop see this note.
- **When a colleague was faster, nothing is refunded.** A refund can carry the version of the order that an earlier step has read. When somebody has refunded or changed something in between, for example while an approval was waiting, the step says so.
- **The money goes back the way it came.** When a customer has paid in two ways, such as with a gift card and a credit card, it goes to as few of them as possible, beginning with the one that has the most left.
- **`byHand` is what somebody has to pay out.** For a bank deposit or cash, Shopify only writes down that the money went back. It moves none.
- **"Work out a refund" says what goods are worth**, with discount and tax. "Refund an order" takes the amount that somebody has approved, and works out nothing by itself.
- **Goods go back to the stock only when the input says so**: `returned` for goods that were sent and came back, `not_sent` for goods that never left. Without it, the stock stays as it is.
- **"Cancel an order" refunds nothing.** Shopify could do both at once. Here the refund is a step of its own, with its own approval. Money that was only reserved is set free. Shopify cancels a moment later, and `isDone: false` says that it is still at it.

**Goods and stock**

- **"Change the stock of goods" adds or takes away.** It names the number that it has read, and Shopify refuses it when somebody has bought something in the same moment. Then the Runtime reads the number again. It never goes below zero.
- **When the answer gets lost, the Runtime asks again within a day** and gets the first answer. After a day nobody can tell, because Shopify has forgotten the call. Then the Runtime changes nothing, and a person looks at the history of the stock.

**What to know**

- **Shopify counts points and not calls.** A shop gets 100 to 2,000 in a second, depending on its plan. Each refund asks for the whole order first. So in a small shop, some refunds at once are done one after the other.
- **Shops for trials and development make only five refunds in a minute.**
- Shopify has no versions of its own. The Runtime makes one from everything that it shows of an order.
- **Not here:** taking money, changing goods or prices, sending goods, discounts, and refunds as store credit.

**Starts.** "Somebody has ordered", "An order was cancelled" and "An order was refunded" ask Shopify every five minutes. To hear of it at once, add webhooks in the admin of the shop under Settings, Notifications, Webhooks, with the address that the page of the connection shows, as JSON, for `Order creation`, `Order cancellation` and `Refund create`. The page shows the secret that signs them. Put it into the place that `events.secret` names.
