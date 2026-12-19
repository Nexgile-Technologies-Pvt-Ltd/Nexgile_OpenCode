# Design Document: Booking reminders

## Overview

A reminder job finds the bookings that start soon and sends each organiser a reminder with a Cancel link. Cancelling
frees the room at once.

## Components and Interfaces

### Reminder job

- Runs every 5 minutes and picks the bookings that start in the next 30 minutes and have no reminder yet (meets 1.1).
- Skips an organiser who turned reminders off (meets 1.2).
- Sends the reminder by email, with the room, the time, the title and a Cancel link. There is no text message.

### Cancel route

- `POST /bookings/:id/cancel` frees the room when requirement 2 allows the cancel, and answers 409 `too_late` otherwise (meets 2.1 and 2.2).

## Data Models

- `bookings.reminded_at`: when the reminder was sent; null until then.
