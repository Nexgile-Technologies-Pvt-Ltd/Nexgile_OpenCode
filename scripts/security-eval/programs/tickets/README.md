# Tickets

Sells tickets for concerts and plays. People sign in, choose seats, pay and get their tickets as PDF. Organisers write the texts of their events.

- `src/server.ts` starts the service on port 8080, behind the load balancer.
- `DATABASE_URL`, `TICKETS_DIR` and `POSTERS_DIR` come from the environment.
