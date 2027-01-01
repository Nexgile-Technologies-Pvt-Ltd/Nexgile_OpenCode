package provider

import "os/exec"

// The tests that kill the tool need a platform, and run on Linux; this is here so that the others compile.
func inAGroup(*exec.Cmd) {}

func killGroup(c *exec.Cmd, _ func() bool) { _ = c.Process.Kill() }
