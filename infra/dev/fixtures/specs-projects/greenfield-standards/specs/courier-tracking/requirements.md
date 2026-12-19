# Requirements Document: Courier tracking

## Introduction

Customers follow their courier on a map from the moment the order leaves the restaurant until it arrives.

## Requirements

### Requirement 1: See the courier on a map

**User Story:** As a customer, I want to see where my courier is, so that I know when to go to the door.

#### Acceptance Criteria

1. WHEN the order has left the restaurant THEN the order page SHALL show the courier's position on a map, at most 15 seconds old.
2. WHEN the order page shows the map THEN it SHALL show the estimated arrival time.
3. WHEN the courier's position is more than 60 seconds old THEN the order page SHALL say that it is not up to date.
