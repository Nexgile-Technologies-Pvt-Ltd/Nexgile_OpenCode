# Bugfix Requirements Document

## Introduction

Login loops after a password reset.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN the user resets a password THEN the system reloads the login page forever

### Expected Behavior (Correct)

2.1 WHEN the user resets a password THEN the system SHALL sign the user in

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the user signs in normally THEN the system SHALL CONTINUE TO sign the user in
