# Design Document: Courier tracking

## Overview

The courier app sends the courier's position to TrackingService, which passes it to the customer's order page with the estimated arrival time.

## Architecture

TrackingService is a new service beside OrderService and MapsService.

## Components and Interfaces

### TrackingService

Receives each courier's position every 10 seconds from the courier app and sends it to the order page over a WebSocket.

To know which customer an order belongs to, TrackingService reads the `orders` table of OrderService's database directly.

It asks MapsService for the estimated arrival time, with a timeout of 1.5 seconds; when MapsService does not answer in time, the page keeps the last estimate.

## Data Models

### CourierPosition

| Field | Type | Notes |
| --- | --- | --- |
| order_id | uuid | the order being delivered |
| courier_phone | text | for the customer to call the courier |
| delivery_address | text | where the courier is going |
| position | point | latitude and longitude |
| recorded_at | timestamp | when the courier app sent it |

Positions, the courier's phone number and the delivery address are stored in the tracking database in the US region, next to the maps provider.

Positions are deleted 24 hours after the order is delivered.

## Error Handling

When the courier app sends no position for 60 seconds, the order page says that the position is not up to date.

## Testing Strategy

A test sends positions every 10 seconds and checks that the page shows each within 15 seconds (criterion 1.1), that it shows the arrival time (1.2), and that it says the position is not up to date after 60 seconds without one (1.3).
