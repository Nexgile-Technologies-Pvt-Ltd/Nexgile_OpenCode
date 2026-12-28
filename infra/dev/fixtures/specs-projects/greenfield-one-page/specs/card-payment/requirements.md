# Requirements Document: Card payment

## Introduction

A shopper pays by card without an account. If the bank does not finish its test of the card payments in time, the shop cannot go live.

## Requirements

### Requirement 1: Pay as a guest

**User Story:** As a shopper, I want to pay without an account, so that I am done quickly.

#### Acceptance Criteria

1. WHEN a shopper presses Pay THEN the shop SHALL ask the bank for the amount of the basket
2. IF the bank refuses the card THEN the shop SHALL keep the basket and name the reason
