# Requirements Document: Ask for leave

## Introduction

An employee asks for leave on a page of the intranet. Sick leave is asked for on the same page.

## Requirements

### Requirement 1: Send a request

**User Story:** As an employee, I want to ask for leave on a page, so that no paper gets lost.

#### Acceptance Criteria

1. WHEN an employee chooses a first and a last day and presses "Send" THEN THE system SHALL send the request to the manager.
2. IF the last day is before the first day THEN THE system SHALL not send the request and SHALL say "The last day is before the first one".
3. WHEN an employee asks for half a day THEN THE system SHALL accept it.
4. WHEN a request has up to 20 working days in one piece THEN THE system SHALL accept it.
5. IF a request has more than 20 working days in one piece THEN THE system SHALL refuse it and name the limit.
6. WHEN the same request is sent a second time THEN THE system SHALL keep the first one and open it.
7. IF the calendar server does not answer THEN THE system SHALL keep the request and enter it as soon as the server answers.
8. IF leave of more than 10 working days is asked for less than 6 weeks before THEN THE system SHALL refuse it.

### Requirement 2: See the days that are left

#### Acceptance Criteria

1. WHEN an employee opens the page THEN THE system SHALL show how many of the 27 days of the year are left.
2. THE system SHALL list 25 requests on a page.
