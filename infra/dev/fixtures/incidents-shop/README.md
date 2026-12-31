# Fabrikam Shop

One repository for the whole shop. Each service has its folder below `services`, its settings in `config/<service>.json`, and its alarms in `monitoring/alerts.json`.

- **Going live.** What is merged into `main` is live about four minutes later. There is no other way. Taking a pull request back is a pull request, too: **Revert** on its page.
- **Logs** are in Loki with the labels `service`, `level` and `env`. **Numbers** are in Prometheus.
- **Tests:** `npm test`. They need nothing but Node.
- At 02:00 UTC the catalogue takes in the pictures of the day, and at 03:00 UTC the invoices of the day are written.
