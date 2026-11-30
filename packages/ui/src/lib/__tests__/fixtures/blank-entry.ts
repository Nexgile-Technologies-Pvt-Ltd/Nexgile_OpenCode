/** Browser entry of tests that only need a blank page (`openSandbox` waits for `__sandboxReady`). */
;(window as unknown as { __sandboxReady: boolean }).__sandboxReady = true
