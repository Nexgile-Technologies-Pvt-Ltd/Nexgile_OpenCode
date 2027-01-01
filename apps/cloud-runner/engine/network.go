package main

import (
	"context"
	"errors"
	"io"
	"net"
	"net/netip"
	"time"

	"gvisor.dev/gvisor/pkg/tcpip"
	"gvisor.dev/gvisor/pkg/tcpip/adapters/gonet"
	"gvisor.dev/gvisor/pkg/tcpip/header"
	"gvisor.dev/gvisor/pkg/tcpip/link/fdbased"
	"gvisor.dev/gvisor/pkg/tcpip/network/arp"
	"gvisor.dev/gvisor/pkg/tcpip/network/ipv4"
	"gvisor.dev/gvisor/pkg/tcpip/stack"
	"gvisor.dev/gvisor/pkg/tcpip/transport/icmp"
	"gvisor.dev/gvisor/pkg/tcpip/transport/tcp"
	"gvisor.dev/gvisor/pkg/tcpip/transport/udp"
	"gvisor.dev/gvisor/pkg/waiter"
)

const (
	nic = tcpip.NICID(1)
	// Where Docker itself finds a proxy, which can say in words why it refuses a host
	saidPort    = 3128
	webPort     = 80
	networkMTU  = 1500
	hostMAC     = "02:00:00:00:00:01"
	guestMAC    = "02:00:00:00:00:02"
	dnsPort     = 53
	tcpWindow   = 1 << 20
	maxDialling = 512
)

// network is the other end of the small machine's only network card: a whole TCP/IP stack in this program. Whatever address
// the machine connects to is answered here and passed on as a connection of the workspace (proxy.go); packets themselves
// never leave this program, so there is nothing that could get past the workspace's rules.
type network struct {
	stack     *stack.Stack
	names     *names
	proxy     *proxy
	onRefused func(*refusal)
}

func newNetwork(fd int, p *proxy, onRefused func(*refusal)) (*network, error) {
	mac, err := net.ParseMAC(hostMAC)
	if err != nil {
		return nil, err
	}
	link, err := fdbased.New(&fdbased.Options{FDs: []int{fd}, MTU: networkMTU, EthernetHeader: true, Address: tcpip.LinkAddress(mac), PacketDispatchMode: fdbased.Readv, RXChecksumOffload: true})
	if err != nil {
		return nil, err
	}
	s := stack.New(stack.Options{
		NetworkProtocols:   []stack.NetworkProtocolFactory{arp.NewProtocol, ipv4.NewProtocol},
		TransportProtocols: []stack.TransportProtocolFactory{tcp.NewProtocol, udp.NewProtocol, icmp.NewProtocol4},
	})
	n := &network{stack: s, names: newNames(), proxy: p, onRefused: onRefused}
	sack := tcpip.TCPSACKEnabled(true)
	s.SetTransportProtocolOption(tcp.ProtocolNumber, &sack)
	if e := s.CreateNIC(nic, link); e != nil {
		return nil, errors.New(e.String())
	}
	own := tcpip.AddrFrom4(hostAddress.As4())
	if e := s.AddProtocolAddress(nic, tcpip.ProtocolAddress{Protocol: ipv4.ProtocolNumber, AddressWithPrefix: tcpip.AddressWithPrefix{Address: own, PrefixLen: 30}}, stack.AddressProperties{}); e != nil {
		return nil, errors.New(e.String())
	}
	s.SetRouteTable([]tcpip.Route{{Destination: header.IPv4EmptySubnet, NIC: nic}})
	// Answer for every address, and send in the name of each
	if e := s.SetPromiscuousMode(nic, true); e != nil {
		return nil, errors.New(e.String())
	}
	if e := s.SetSpoofing(nic, true); e != nil {
		return nil, errors.New(e.String())
	}
	forward := tcp.NewForwarder(s, tcpWindow, maxDialling, n.connect)
	s.SetTransportProtocolHandler(tcp.ProtocolNumber, forward.HandlePacket)
	// No UDP but DNS: the forwarder answers "port unreachable" for all else
	s.SetTransportProtocolHandler(udp.ProtocolNumber, udp.NewForwarder(s, n.packet).HandlePacket)
	return n, nil
}

func (n *network) connect(r *tcp.ForwarderRequest) {
	id := r.ID()
	to, port := netip.AddrFrom4(id.LocalAddress.As4()), id.LocalPort
	open := func() (net.Conn, bool) {
		var wq waiter.Queue
		ep, e := r.CreateEndpoint(&wq)
		if e != nil {
			r.Complete(true)
			return nil, false
		}
		r.Complete(false)
		ep.SocketOptions().SetKeepAlive(true)
		return gonet.NewTCPConn(&wq, ep), true
	}
	if to == hostAddress && port == dnsPort {
		if c, ok := open(); ok {
			n.dnsOverTCP(c)
		}
		return
	}
	if to == hostAddress && port == saidPort {
		if c, ok := open(); ok {
			n.saidProxy(c)
		}
		return
	}
	host := to.String()
	if to == hostAddress {
		// host.docker.internal: the workspace's own programs
		host = "localhost"
	} else if name, ok := n.names.name(to); ok {
		host = name
	}
	out, err := n.proxy.dial(context.Background(), host, port)
	if err != nil {
		var no *refusal
		if errors.As(err, &no) && n.onRefused != nil {
			n.onRefused(no)
		}
		if no != nil && port == webPort {
			if c, ok := open(); ok {
				refuseWeb(c, no)
			}
			return
		}
		r.Complete(true)
		return
	}
	in, ok := open()
	if !ok {
		out.Close()
		return
	}
	join(in, out)
}

func (n *network) lookup(name string) (netip.Addr, bool) {
	switch name = cleanName(name); name {
	case "host.docker.internal", "gateway.docker.internal":
		return hostAddress, true
	}
	for i := range len(name) {
		if name[i] == '.' {
			return n.names.address(name), true
		}
	}
	return netip.Addr{}, false
}

func (n *network) packet(r *udp.ForwarderRequest) bool {
	id := r.ID()
	if netip.AddrFrom4(id.LocalAddress.As4()) != hostAddress || id.LocalPort != dnsPort {
		return false
	}
	var wq waiter.Queue
	ep, e := r.CreateEndpoint(&wq)
	if e != nil {
		return true
	}
	c := gonet.NewUDPConn(&wq, ep)
	go func() {
		defer c.Close()
		buf := make([]byte, 1500)
		for {
			_ = c.SetReadDeadline(time.Now().Add(10 * time.Second))
			got, err := c.Read(buf)
			if err != nil {
				return
			}
			if answer, err := answerDNS(buf[:got], n.lookup); err == nil {
				_, _ = c.Write(answer)
			}
		}
	}()
	return true
}

func (n *network) dnsOverTCP(c net.Conn) {
	defer c.Close()
	size := make([]byte, 2)
	for {
		_ = c.SetDeadline(time.Now().Add(10 * time.Second))
		if _, err := io.ReadFull(c, size); err != nil {
			return
		}
		query := make([]byte, int(size[0])<<8|int(size[1]))
		if _, err := io.ReadFull(c, query); err != nil {
			return
		}
		answer, err := answerDNS(query, n.lookup)
		if err != nil {
			return
		}
		if _, err := c.Write(append([]byte{byte(len(answer) >> 8), byte(len(answer))}, answer...)); err != nil {
			return
		}
	}
}

// dialGuest opens a connection to a port of the small machine itself.
func (n *network) dialGuest(ctx context.Context, port uint16) (net.Conn, error) {
	return gonet.DialContextTCP(ctx, n.stack, tcpip.FullAddress{NIC: nic, Addr: tcpip.AddrFrom4(guestAddress.As4()), Port: port}, ipv4.ProtocolNumber)
}
