//go:build unix

package provider

import (
	"os/exec"
	"syscall"
)

// inAGroup: the tool starts the provider, and both are killed together.
func inAGroup(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }

func killGroup(c *exec.Cmd) { _ = syscall.Kill(-c.Process.Pid, syscall.SIGKILL) }
