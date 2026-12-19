# Design Document: Stock alerts

## Overview

This design meets the requirements of this spec, Stock alerts (criteria 1.1 to 2.2): a shopper leaves an email address on the page of an item that is out of stock, and the shop emails that address once staff restock the item.

## Architecture

The item's page posts the form to a new route of the shop's API, which keeps each alert in the `stock_alerts` table. Emails go out through the shop's existing mail service.

## Components and Interfaces

- **Alert form.** Shown on the page of an item whose stock is 0, to a signed-in shopper only: a Tell me button that asks for an alert for the email address of the shopper's account. A shopper who is not signed in sees "Sign in to get an alert" instead.
- **Alerts API.** `POST /items/:id/alerts` keeps an alert for the item and the address, or keeps the one already waiting for that address (meets 1.1 and 1.2), and answers 201 with "We will email you when it is back." It answers 429 `too_many_alerts` when a shopper sends too many requests.
- **Restock sender.** Every 10 minutes, a job finds the items whose stock went from 0 to more than 0 since its last run, emails each address waiting for them with a link to the item's page, and deletes those alerts (meets 2.1).
- **Back-in-stock mailer.** When staff save a stock above 0 for an item whose stock was 0, it emails every address waiting for that item with a link to the item's page, and deletes those alerts (meets 2.1).
- **Expiry job.** Once a day, deletes the alerts made more than 90 days ago (meets 2.2).

## Data Models

The table `stock_alerts`:

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `item_id` | uuid | the item it waits for |
| `email` | text | at most 254 characters; one row for an item and an address |
| `created_at` | timestamptz | |

## Error Handling

- An address that is not an email address: 400 `invalid_email`, and nothing is kept.
- An item that is in stock: 409 `in_stock`, and nothing is kept.

## Testing Strategy

Integration tests of the route for criteria 1.1 and 1.2, of the restock emails for 2.1 with the stock set from 0 to 5, and of the expiry job for 2.2 with the clock moved on 91 days.
