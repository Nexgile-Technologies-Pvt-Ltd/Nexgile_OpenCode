package main

import (
	"encoding/binary"
	"net/netip"
	"strings"
	"testing"
)

func question(name string, kind uint16) []byte {
	q := []byte{0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0}
	for _, label := range strings.Split(name, ".") {
		q = append(append(q, byte(len(label))), label...)
	}
	q = append(q, 0)
	q = binary.BigEndian.AppendUint16(q, kind)
	return append(q, 0, 1)
}

func TestAnswerDNS(t *testing.T) {
	n := &network{names: newNames()}
	answer, err := answerDNS(question("Registry.Example.test", dnsTypeA), n.lookup)
	if err != nil {
		t.Fatal(err)
	}
	if got := binary.BigEndian.Uint16(answer[6:]); answer[0] != 0x12 || answer[2]&0x80 == 0 || answer[3]&15 != 0 || got != 1 {
		t.Fatalf("not an answer with one address: % x", answer)
	}
	address, _ := netip.AddrFromSlice(answer[len(answer)-4:])
	if name, ok := n.names.name(address); !ok || name != "registry.example.test" {
		t.Fatalf("%s leads back to %q", address, name)
	}
	if again, _ := n.lookup("registry.example.test."); again != address {
		t.Fatalf("another address the second time: %s", again)
	}

	// No IPv6 address, and no "there is no such name", after which a program would not ask for the other
	if answer, err = answerDNS(question("registry.example.test", 28), n.lookup); err != nil || answer[3]&15 != 0 || binary.BigEndian.Uint16(answer[6:]) != 0 {
		t.Fatalf("AAAA: % x %v", answer, err)
	}
	// One of Docker's own names
	if answer, err = answerDNS(question("db", dnsTypeA), n.lookup); err != nil || answer[3]&15 != 3 {
		t.Fatalf("a name without a dot: % x %v", answer, err)
	}
	if answer, err = answerDNS(question("host.docker.internal", dnsTypeA), n.lookup); err != nil || !strings.HasSuffix(string(answer), string(hostAddress.AsSlice())) {
		t.Fatalf("host.docker.internal: % x %v", answer, err)
	}
}

func TestBrokenDNSQuestions(t *testing.T) {
	n := &network{names: newNames()}
	whole := question("a.example.test", dnsTypeA)
	for i := range whole {
		if _, err := answerDNS(whole[:i], n.lookup); err == nil {
			t.Fatalf("%d bytes of a question were answered", i)
		}
	}
	pointer := append(append([]byte(nil), whole[:12]...), 0xc0, 12, 0, 1, 0, 1)
	long := question(strings.TrimSuffix(strings.Repeat("a23456789.", 30), "."), dnsTypeA)
	control := question("a\x01.test", dnsTypeA)
	for _, q := range [][]byte{pointer, long, control, nil} {
		if _, err := answerDNS(q, n.lookup); err == nil {
			t.Fatalf("answered % x", q)
		}
	}
}

func FuzzAnswerDNS(f *testing.F) {
	f.Add(question("registry.example.test", dnsTypeA))
	n := &network{names: newNames()}
	f.Fuzz(func(t *testing.T, q []byte) {
		if out, err := answerDNS(q, n.lookup); err == nil && len(out) > dnsMaxPacket {
			t.Fatalf("%d bytes", len(out))
		}
	})
}

func TestNamesTakeTheOldestAddress(t *testing.T) {
	n := newNames()
	n.next = lastName
	last, first := n.address("last.test"), n.address("first.test")
	if last != lastName || first != firstName {
		t.Fatalf("%s, %s", last, first)
	}
	n.next = lastName
	if n.address("new.test") != lastName {
		t.Fatal("the oldest address was not given again")
	}
	if name, _ := n.name(lastName); name != "new.test" {
		t.Fatalf("%s is still %q", lastName, name)
	}
	if n.address("last.test") == lastName {
		t.Fatal("a name kept an address that has gone to another")
	}
}
