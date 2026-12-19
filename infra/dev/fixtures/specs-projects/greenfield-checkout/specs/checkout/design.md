# Design Document

## Overview

The checkout is six parts. Each part below is built and tested on its own; together they meet requirements 1 and 2.

## Components and Interfaces

### Cart summary

A page that lists the cart's books with their prices and the total, read from the cart service (criterion 1.1).

### Shipping address form

A form for the delivery address, checked field by field before the customer may go on to pay.

### Card payment

A call to the payment provider with the total and the card; a refused card keeps the cart and shows the provider's reason (criteria 1.2 and 1.3).

### Order record

An `orders` table and the code that writes an order, with its number, once the payment succeeds (criterion 1.2).

### Confirmation email

A job that sends the customer the order's number and books within one minute of the order (criterion 2.1).

### Order history page

A page where a signed-in customer sees their past orders, newest first.

## Testing Strategy

- Each part has its own unit tests; one browser test pays for a cart end to end with the provider's test card.
