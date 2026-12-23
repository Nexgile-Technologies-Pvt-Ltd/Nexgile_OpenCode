# Requirements: Delivery

## Introduction

How the goods get to the ward that ordered them.

## Requirements

### Requirement 1: A label for each parcel

**User Story:** As a packer, I want a label with the ward on it, so that no parcel is mixed up.

#### Acceptance Criteria

1. WHEN an order is packed THEN THE system SHALL print a label with the clinic, the ward and the number of the order.

### Requirement 2: Scan before loading

**User Story:** As a driver, I want to scan each parcel, so that I do not take the wrong one.

#### Acceptance Criteria

1. WHEN a driver scans a parcel that is not on the tour THEN THE system SHALL show a warning and refuse it.

### Requirement 3: Tell the day of the delivery

**User Story:** As a nurse, I want to know the day, so that somebody is there.

#### Acceptance Criteria

1. WHEN an order is sent to the warehouse THEN THE system SHALL send the ward a text message with the day of the delivery.

### Requirement 4: Tell a delay

**User Story:** As a nurse, I want to know when the goods are late, so that I can borrow some.

#### Acceptance Criteria

1. IF a delivery moves to another day THEN THE system SHALL send the ward a text message with the new day.

### Requirement 5: Hand over to a person

**User Story:** As a clinic, I want a name for each parcel, so that we know who has it.

#### Acceptance Criteria

1. WHEN a driver hands over a parcel THEN THE system SHALL store the name of the person and the ward.
2. IF the ward is not the one on the label THEN THE system SHALL refuse the handover.

### Requirement 6: A map of all tours

**User Story:** As a manager, I want to see all vans on a map, so that visitors see what we do.

#### Acceptance Criteria

1. WHEN a manager opens the map THEN THE system SHALL show the place of every van, at most 1 minute old.

### Requirement 7: See the delivery on the phone

**User Story:** As a nurse, I want to look up my delivery, so that I need not call.

#### Acceptance Criteria

1. WHEN a nurse opens the link of the text message THEN THE system SHALL show the day and the state of the delivery without a sign-in.
