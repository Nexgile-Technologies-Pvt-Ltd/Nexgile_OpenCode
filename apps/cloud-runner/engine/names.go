package main

import (
	"net/netip"
	"strings"
	"sync"
)

// The addresses of the small machine's network. The range 198.18.0.0/15 is set aside for measurements (RFC 2544), so no
// real host has one of them, and Docker's own networks do not use it.
var (
	hostAddress  = netip.MustParseAddr("198.19.0.1") // `machine`: DNS, and the workspace itself (host.docker.internal)
	guestAddress = netip.MustParseAddr("198.19.0.2") // the small machine
	firstName    = netip.MustParseAddr("198.18.0.1") // from here on: one address for each name that was asked for
	lastName     = netip.MustParseAddr("198.18.255.254")
)

// names gives every host name an address of its own. The small machine has no way to the internet but through the
// workspace's proxy, which decides by name; so a connection has to be traced back to the name that it was meant for.
type names struct {
	mu     sync.Mutex
	byName map[string]netip.Addr
	byAddr map[netip.Addr]string
	next   netip.Addr
}

func newNames() *names {
	return &names{byName: map[string]netip.Addr{}, byAddr: map[netip.Addr]string{}, next: firstName}
}

func cleanName(name string) string {
	return strings.ToLower(strings.TrimSuffix(name, "."))
}

// address returns the name's address, a new one when it has none. When all are used, the oldest goes to the new name.
func (n *names) address(name string) netip.Addr {
	name = cleanName(name)
	n.mu.Lock()
	defer n.mu.Unlock()
	if a, ok := n.byName[name]; ok {
		return a
	}
	a := n.next
	if n.next = a.Next(); lastName.Less(n.next) {
		n.next = firstName
	}
	if old, ok := n.byAddr[a]; ok {
		delete(n.byName, old)
	}
	n.byName[name] = a
	n.byAddr[a] = name
	return a
}

// name returns what an address was given for.
func (n *names) name(a netip.Addr) (string, bool) {
	n.mu.Lock()
	defer n.mu.Unlock()
	name, ok := n.byAddr[a]
	return name, ok
}
