# Paying by invoice

## Overview

The handbook promises that business customers can pay by invoice: they choose **Pay by invoice** at the checkout and enter the number of their company, the invoice comes by email and is paid within 14 days (handbook, 9. Paying › By invoice). No code in the repository implements this. The checkout page has only the card fields, the payment service works only with cards through Brackenpay, the account has no company number, and no message of the shop is an invoice. The promise is recorded with the promises that have no code in this run.

## Words

- **Invoice**: a bill for an order, sent by email to a business customer, to be paid within 14 days after choosing **Pay by invoice** at the checkout, as the handbook describes it.

## Requirements

_One part like the one below for each thing that somebody can do here. Its number never changes._

## Rules

_Limits, amounts, times and rights that hold for all of them._

## Not part of this

- Paying by card is on the page Paying for an order by card; paying again after a refused card is on the page Paying again after a refused card.
- The checkout page with its address and card fields is on the page Placing and paying for orders.
- Accounts, signing in and creating an account are on [Creating an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/creating-an-account), [Signing in to a customer account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/signing-in-to-a-customer-account) and [Deleting an account](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/deleting-an-account); the account has no company number.
- The emails of the shop are on [Emails about orders](http://localhost:5180/o/dev18-jdkql/specs/SHT/features/emails-about-orders); none of them is an invoice.