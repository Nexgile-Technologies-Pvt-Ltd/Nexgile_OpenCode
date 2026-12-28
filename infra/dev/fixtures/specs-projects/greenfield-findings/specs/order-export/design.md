# Design Document: Order export

## Overview

A job writes the file, so that nobody waits for a large month. The link in the email opens it.

## Components and Interfaces

- **Export button.** On the page Orders, for everybody of the shop staff: they choose a month and press Export.
- **Export job.** Reads the orders of the month and writes one line for each order, with its number, its day and its total
  (meets 1.1). When the database does not answer it tries 5 times, and then the page Orders says that the export failed.
- **Email job.** Emails the owner the link to the file (meets 1.2). When the mail service refuses the email it tries 3 times,
  one minute apart.
- **Link page.** Opens the file for the owner and answers 403 to everybody else (meets 1.3).
- **Night cleaner.** Every night it deletes the export files that are older than 7 days; their links then say that they have
  expired (meets 1.2).
- **File sweeper.** Every Sunday it removes the files of exports that were made more than 7 days ago.

## Data Models

The files lie in the shop's own storage, in the folder `exports`, named after the month.

## Testing Strategy

A test for each of the criteria 1.1 to 1.3, and one for each job that finds its service down.
