/*
 * The clock of `bun run test:day` (../on-another-day.ts), put in front of Bun and PostgreSQL with LD_PRELOAD.
 *
 * It moves the time of day by CLOCK_AHEAD_SECONDS and nothing else: the clock that only counts on (CLOCK_MONOTONIC) and
 * every timer stay as they are. `faketime` does more than that, and under it PostgreSQL never ends a statement at its
 * statement_timeout, so each test that waits for a limit or a lock hangs.
 *
 * A wait "until this moment of the day" gets a moment of the moved clock, which the system would take for one in so
 * many days. It is moved back here.
 */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <pthread.h>
#include <semaphore.h>
#include <stdlib.h>
#include <sys/syscall.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

static long ahead(void) {
  static long seconds;
  static int known;
  if (!known) {
    const char *text = getenv("CLOCK_AHEAD_SECONDS");
    seconds = text ? atol(text) : 0;
    known = 1;
  }
  return seconds;
}

static int of_the_day(clockid_t clock) { return clock == CLOCK_REALTIME || clock == CLOCK_REALTIME_COARSE; }

int clock_gettime(clockid_t clock, struct timespec *at) {
  int result = syscall(SYS_clock_gettime, clock, at);
  if (result == 0 && of_the_day(clock)) at->tv_sec += ahead();
  return result;
}

int gettimeofday(struct timeval *restrict at, void *restrict zone) {
  struct timespec now;
  (void)zone;
  if (clock_gettime(CLOCK_REALTIME, &now) != 0) return -1;
  at->tv_sec = now.tv_sec;
  at->tv_usec = now.tv_nsec / 1000;
  return 0;
}

time_t time(time_t *at) {
  struct timespec now;
  clock_gettime(CLOCK_REALTIME, &now);
  if (at) *at = now.tv_sec;
  return now.tv_sec;
}

int timespec_get(struct timespec *at, int base) { return base == TIME_UTC && clock_gettime(CLOCK_REALTIME, at) == 0 ? base : 0; }

/* `until` as the system counts it, when it was worked out with the moved clock. */
static struct timespec real(const struct timespec *until) {
  struct timespec now, out = *until;
  long by = ahead(), away;
  syscall(SYS_clock_gettime, CLOCK_REALTIME, &now);
  away = until->tv_sec - now.tv_sec;
  if (by > 0 ? away > by / 2 : away < by / 2) out.tv_sec -= by;
  return out;
}

/* glibc keeps two versions of this one, and a plain dlsym can give the one from before 2003. */
static void *next(const char *name, const char *version) {
  void *found = version ? dlvsym(RTLD_NEXT, name, version) : NULL;
  return found ? found : dlsym(RTLD_NEXT, name);
}

int pthread_cond_timedwait(pthread_cond_t *restrict cond, pthread_mutex_t *restrict mutex, const struct timespec *restrict until) {
  static int (*wait)(pthread_cond_t *, pthread_mutex_t *, const struct timespec *);
  struct timespec at = real(until);
  if (!wait) wait = next("pthread_cond_timedwait", "GLIBC_2.3.2");
  return wait(cond, mutex, &at);
}

int pthread_cond_clockwait(pthread_cond_t *restrict cond, pthread_mutex_t *restrict mutex, clockid_t clock, const struct timespec *restrict until) {
  static int (*wait)(pthread_cond_t *, pthread_mutex_t *, clockid_t, const struct timespec *);
  struct timespec at = of_the_day(clock) ? real(until) : *until;
  if (!wait) wait = next("pthread_cond_clockwait", NULL);
  return wait(cond, mutex, clock, &at);
}

int sem_timedwait(sem_t *restrict sem, const struct timespec *restrict until) {
  static int (*wait)(sem_t *, const struct timespec *);
  struct timespec at = real(until);
  if (!wait) wait = next("sem_timedwait", NULL);
  return wait(sem, &at);
}
