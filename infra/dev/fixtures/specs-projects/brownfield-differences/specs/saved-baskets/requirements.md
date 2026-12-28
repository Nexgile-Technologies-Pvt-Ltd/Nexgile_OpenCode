# Requirements Document

## Introduction

A shopper finds their basket again on the next visit.

## Requirements

### Requirement 1

**User Story:** As a shopper, I want to find my basket again, so that I can order later.

#### Acceptance Criteria

1. WHEN a shopper has not come back for 90 days THEN the system SHALL delete their saved basket.
2. IF a basket holds 100 different items THEN the system SHALL refuse another one and say that the basket is full.
3. IF an item is sold out THEN the system SHALL refuse to add it and say so.
