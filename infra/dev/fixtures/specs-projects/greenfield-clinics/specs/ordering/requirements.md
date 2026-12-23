# Requirements: Ordering

## Introduction

How an order gets from a clinic into the system of the wholesaler.

## Requirements

### Requirement 1: Take an order on the phone

**User Story:** As a clerk, I want to type an order while the clinic is on the phone, so that no fax is needed.

#### Acceptance Criteria

1. WHEN a clerk opens a new order THEN THE system SHALL show the articles this clinic ordered in the last 12 months first.
2. WHEN a clerk types part of the name of an article THEN THE system SHALL list the articles that match within 1 second.

### Requirement 2: Know the caller

**User Story:** As a clerk, I want to see who calls, so that the order is for the right clinic.

#### Acceptance Criteria

1. WHEN a call arrives from a number of a clinic THEN THE system SHALL open that clinic.
2. IF a number belongs to several clinics THEN THE system SHALL ask the clerk which one it is.

### Requirement 3: Read the order back

**User Story:** As a caller, I want to hear what I ordered, so that a mistake is found on the phone.

#### Acceptance Criteria

1. WHEN the clerk ends an order THEN THE system SHALL show the articles and the amounts in the order they were said.

### Requirement 4: Order the same again

**User Story:** As a nurse, I want to order what I always order, so that the call takes a minute.

#### Acceptance Criteria

1. WHEN a clerk chooses an earlier order THEN THE system SHALL copy its articles into the new one.

### Requirement 5: Confirm the address

**User Story:** As a caller, I want to confirm where the goods go, so that they do not end up elsewhere.

#### Acceptance Criteria

1. WHEN an order is ended THEN THE system SHALL ask the clerk to confirm the ward and the address of the delivery.
2. IF the address was not confirmed THEN THE system SHALL NOT send the order to the warehouse.

### Requirement 6: Order without a sign-in

**User Story:** As a nurse, I want to order without a password, so that anyone on the ward can call.

#### Acceptance Criteria

1. WHEN a person of a clinic calls THEN THE system SHALL take the order with the name of the person only.

### Requirement 7: Dark theme

**User Story:** As a clerk, I want a dark theme, so that the page looks modern.

#### Acceptance Criteria

1. WHERE a clerk chooses the dark theme THE system SHALL show every page in it.

### Requirement 8: Say what is not in stock

**User Story:** As a caller, I want to hear at once what is missing, so that I know when it comes.

#### Acceptance Criteria

1. WHEN an article is not in stock THEN THE system SHALL show the clerk the day it is expected.
