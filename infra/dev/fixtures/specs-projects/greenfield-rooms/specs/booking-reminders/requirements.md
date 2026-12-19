# Requirements Document: Booking reminders

## Introduction

The organiser of a booking gets a reminder shortly before the meeting, with a way to cancel it, so that a room nobody
needs is free for others. The feature document Room booking says how rooms are booked.

## Requirements

### Requirement 1: Remind the organiser

**User Story:** As an organiser, I want a reminder before my booking starts, so that I do not forget the meeting or keep a room I no longer need.

#### Acceptance Criteria

1. WHEN a booking starts in 30 minutes THEN the system SHALL send its organiser a reminder that names the room, the time and the title.
2. WHEN the organiser has turned reminders off in their settings THEN the system SHALL NOT send them a reminder.

### Requirement 2: Cancel a booking

**User Story:** As an organiser, I want to cancel a booking I no longer need, so that someone else can book the room.

#### Acceptance Criteria

1. WHEN the organiser cancels a booking at least 15 minutes before it starts THEN the system SHALL free the room for others to book.
2. WHEN the organiser cancels a booking that starts in less than 15 minutes THEN the system SHALL refuse and say that the room stays booked.
