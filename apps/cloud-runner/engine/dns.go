package main

import (
	"encoding/binary"
	"errors"
	"net/netip"
	"strings"
)

const (
	dnsTypeA     = 1
	dnsClassIN   = 1
	dnsTTL       = 60
	dnsMaxPacket = 512
)

var errNoQuestion = errors.New("not a DNS question")

// answerDNS answers one question. Every name gets an address: whether it may be reached is decided when somebody connects,
// by the workspace's proxy. There are no IPv6 addresses, and no answers of other kinds (NODATA, not NXDOMAIN, so that a
// program goes on to ask for the IPv4 address). A name without a dot is one of Docker's own and not found.
func answerDNS(query []byte, lookup func(name string) (netip.Addr, bool)) ([]byte, error) {
	if len(query) < 12 || query[2]&0x80 != 0 || binary.BigEndian.Uint16(query[4:6]) != 1 {
		return nil, errNoQuestion
	}
	name, end, err := readName(query, 12)
	if err != nil || end+4 > len(query) {
		return nil, errNoQuestion
	}
	kind, class := binary.BigEndian.Uint16(query[end:]), binary.BigEndian.Uint16(query[end+2:])
	question := query[12 : end+4]

	out := make([]byte, 12, dnsMaxPacket)
	copy(out, query[:2])
	out[2] = 0x80 | query[2]&0x79 // an answer; the same operation, recursion wanted as asked
	out[3] = 0x80                 // recursion is there
	binary.BigEndian.PutUint16(out[4:], 1)
	out = append(out, question...)
	if query[2]&0x78 != 0 {
		out[3] |= 4 // an operation that is not here
		return out, nil
	}
	if class != dnsClassIN {
		return out, nil
	}
	address, found := lookup(name)
	if !found {
		out[3] |= 3 // no such name
		return out, nil
	}
	if kind != dnsTypeA {
		return out, nil
	}
	binary.BigEndian.PutUint16(out[6:], 1)
	out = append(out, 0xc0, 12, 0, dnsTypeA, 0, dnsClassIN)
	out = binary.BigEndian.AppendUint32(out, dnsTTL)
	v4 := address.As4()
	out = append(out, 0, 4)
	return append(out, v4[:]...), nil
}

func readName(packet []byte, at int) (string, int, error) {
	var labels []string
	total := 0
	for {
		if at >= len(packet) {
			return "", 0, errNoQuestion
		}
		n := int(packet[at])
		at++
		if n == 0 {
			return strings.Join(labels, "."), at, nil
		}
		// A question has no reason to point somewhere else
		if n > 63 || at+n > len(packet) {
			return "", 0, errNoQuestion
		}
		if total += n + 1; total > 254 {
			return "", 0, errNoQuestion
		}
		label := packet[at : at+n]
		for _, c := range label {
			if c <= ' ' || c == '.' || c > '~' {
				return "", 0, errNoQuestion
			}
		}
		labels = append(labels, string(label))
		at += n
	}
}
