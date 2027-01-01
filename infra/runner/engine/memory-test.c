// What went wrong in the memory of the small machine that containers run in (linux/0005-mappings-on-the-host.patch), each as
// a program that sees it: infra/runner/docker-smoke.ts builds this in a workspace and runs it in a container.
//   cc -O1 -static -pthread -o memory-test memory-test.c && ./memory-test <seconds> <MiB>
#define _GNU_SOURCE
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define PAGE 4096L
#define PAGES 64

static void *area_of(size_t size) {
  void *area = mmap(0, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  if (area == MAP_FAILED) exit(2);
  return area;
}

// An area with holes takes the place of one that had pages: the holes hold nothing
static int moved(void) {
  const size_t size = 2 << 20;
  int wrong = 0;
  char *all = mmap(0, 6 * size, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  char *from = (char *)(((size_t)all + size - 1) & ~(size - 1)), *to = from + 2 * size;
  mmap(from, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0);
  mmap(to, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0);
  memset(to, 'x', size);
  from[0] = 'y';
  if (mremap(from, size, size, MREMAP_MAYMOVE | MREMAP_FIXED, to) != to || to[0] != 'y') return 1;
  for (size_t i = PAGE; i < size; i += PAGE) wrong += to[i] != 0;
  return wrong;
}

// Neighbours in the process that are far from each other in memory need more mappings than the host gives
static int scattered(size_t mib) {
  size_t pages = mib * 256, *order = malloc(pages * sizeof *order);
  long *area = area_of(pages * PAGE);
  int wrong = 0;
  for (size_t i = 0; i < pages; i++) order[i] = i;
  srand(7);
  for (size_t i = pages - 1; i > 0; i--) {
    size_t other = ((size_t)rand() * 32768 + rand()) % (i + 1), kept = order[i];
    order[i] = order[other];
    order[other] = kept;
  }
  for (size_t i = 0; i < pages; i++) area[order[i] * PAGE / sizeof *area] = order[i] + 1;
  for (size_t i = 0; i < pages; i++) wrong += area[i * PAGE / sizeof *area] != (long)i + 1;
  munmap(area, pages * PAGE);
  free(order);
  return wrong;
}

static volatile long *shared, *counter;
static volatile int stop;
static volatile long foreign, reads;

static void *reader(void *unused) {
  while (!stop) {
    for (int i = 0; i < PAGES; i++, reads++) {
      long value = shared[i * PAGE / sizeof *shared];
      foreign += value != 0 && value != 0x1111;
    }
  }
  return unused;
}
static void *giver(void *unused) {
  while (!stop) {
    for (int i = 0; i < PAGES; i++) shared[i * PAGE / sizeof *shared] = 0x1111;
    madvise((void *)shared, PAGES * PAGE, MADV_DONTNEED);
  }
  return unused;
}
static void *taker(void *unused) {
  while (!stop) {
    char *area = area_of(PAGES * PAGE);
    memset(area, 0xee, PAGES * PAGE);
    munmap(area, PAGES * PAGE);
  }
  return unused;
}
static void *writer(void *unused) {
  while (!stop) counter[0]++;
  return unused;
}

// A thread reads and writes while others give pages back, and while a child has a copy of them
static int together(int seconds, long *changed) {
  void *(*work[])(void *) = {reader, giver, taker, writer};
  pthread_t threads[4];
  time_t end = time(0) + seconds;
  shared = area_of(PAGES * PAGE);
  counter = area_of(PAGE);
  for (int i = 0; i < 4; i++) pthread_create(&threads[i], 0, work[i], 0);
  while (time(0) < end) {
    int status;
    pid_t child = fork();
    if (child == 0) {
      long before = counter[0];
      for (volatile int i = 0; i < 300000; i++) {}
      _exit(counter[0] != before);
    }
    waitpid(child, &status, 0);
    *changed += status != 0;
  }
  stop = 1;
  for (int i = 0; i < 4; i++) pthread_join(threads[i], 0);
  return foreign != 0 || reads == 0;
}

int main(int count, char **args) {
  long changed = 0;
  int holes = moved(), lost = scattered(count > 2 ? atol(args[2]) : 400), mixed = together(count > 1 ? atoi(args[1]) : 4, &changed);
  printf("moved: %d wrong, scattered: %d wrong, together: %ld foreign, %ld changed\n", holes, lost, foreign, changed);
  return holes || lost || mixed || changed;
}
