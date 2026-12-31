# Clinic

Patients book appointments, doctors keep notes, the laboratory sends its results. Staff sign in with a password, patients with a link from their letter.

Runs with `gunicorn clinic.app:app` behind the hospital's proxy, which is open to the internet for patients.
