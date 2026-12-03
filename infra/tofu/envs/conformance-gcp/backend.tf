# No backend: a conformance run applies, tests and destroys this environment in
# one workflow job, which keeps the state on its own disk for the job's life.
# If a job dies before its destroy, the clean-up job deletes what the run left
# by its nexgile:expires label (OPS-17 step 4).
