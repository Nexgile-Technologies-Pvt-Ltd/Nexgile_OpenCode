# Requirements: Invoices

## Introduction

How the wholesaler gets its money.

## Requirements

### Requirement 1: An invoice with the delivery

**User Story:** As accounting, I want the invoice to leave with the goods, so that the 30 days begin at once.

#### Acceptance Criteria

1. WHEN a parcel is handed over THEN THE system SHALL send the invoice of the order to the clinic within 1 hour.

### Requirement 2: Remind before it is late

**User Story:** As a clinic, I want a reminder, so that I do not forget an invoice.

#### Acceptance Criteria

1. WHEN an invoice is open for 20 days THEN THE system SHALL send the clinic a reminder.

### Requirement 3: The number of the order on the invoice

**User Story:** As a clinic, I want to see what an invoice is for, so that nobody has to ask before it is paid.

#### Acceptance Criteria

1. WHEN an invoice is made THEN THE system SHALL show the number of the order, the ward and the name of the caller on it.

### Requirement 4: See what is open

**User Story:** As accounting, I want a list of open invoices, so that I call the right clinics.

#### Acceptance Criteria

1. WHEN accounting opens the list THEN THE system SHALL show the invoices that are open for more than 30 days first.

### Requirement 5: Stop deliveries for unpaid invoices

**User Story:** As accounting, I want to stop orders of clinics that do not pay, so that they pay.

#### Acceptance Criteria

1. IF an invoice is open for more than 60 days THEN THE system SHALL ask accounting before an order of this clinic is sent to the warehouse.
