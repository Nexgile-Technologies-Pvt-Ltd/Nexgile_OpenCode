// Command nexgile-engine runs the unmodified Docker engine for a workspace (MCH-5) in a small machine without any right of
// its own: a Linux kernel that is an ordinary program (User-mode Linux), started as the user that runs the workspace's
// commands, inside the sandbox that they run in. docs/cloud/docker-in-a-workspace.md describes it, ADR 0050 says why.
//
//	nexgile-engine machine   outside: starts the kernel, is its network, its socket of the Docker API and its ports
//	nexgile-engine guest     inside: the first process, which starts Docker and answers `machine`
package main

import (
	"fmt"
	"os"
)

func main() {
	mode := ""
	if len(os.Args) > 1 {
		mode = os.Args[1]
	}
	var err error
	switch {
	case mode == "machine":
		err = runMachine(os.Stdin, os.Stdout)
	case mode == "guest" || os.Getpid() == 1:
		err = runGuest()
	default:
		err = fmt.Errorf("usage: nexgile-engine machine|guest")
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "nexgile-engine:", err)
		os.Exit(1)
	}
}
