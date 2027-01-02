//go:build unix

package provider

import (
	"os/exec"
	"syscall"
	"time"
)

// inAGroup: the tool starts the provider, and both are killed together.
func inAGroup(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }

// killGroup kills them where they stand as soon as isWhole says so: they hold still while it looks.
func killGroup(c *exec.Cmd, isWhole func() bool) {
	for try := 0; try < 100; try++ {
		_ = syscall.Kill(-c.Process.Pid, syscall.SIGSTOP)
		time.Sleep(5 * time.Millisecond)
		if isWhole() {
			break
		}
		_ = syscall.Kill(-c.Process.Pid, syscall.SIGCONT)
		time.Sleep(time.Millisecond)
	}
	_ = syscall.Kill(-c.Process.Pid, syscall.SIGKILL)
}
