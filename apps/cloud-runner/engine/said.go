package main

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// A connection that is refused tells a program nothing but that. Two places can say more: Docker itself, which pulls and
// pushes images through a proxy whose answer it repeats word for word, and a web page without encryption.

const askWithin = 30 * time.Second

// saidProxy answers one `CONNECT host:port` of the Docker engine.
func (n *network) saidProxy(c net.Conn) {
	_ = c.SetDeadline(time.Now().Add(askWithin))
	in := bufio.NewReaderSize(c, 16<<10)
	req, err := http.ReadRequest(in)
	if err != nil {
		c.Close()
		return
	}
	if req.Method != http.MethodConnect {
		n.saidPlain(c, in, req)
		return
	}
	host, port, err := target(req.Host, 443)
	if err != nil {
		answer(c, http.StatusBadRequest, "This is no address: "+req.Host)
		return
	}
	out, err := n.proxy.dial(context.Background(), host, port)
	if err != nil {
		n.sayRefused(c, err)
		return
	}
	if _, err := io.WriteString(c, "HTTP/1.1 200 OK\r\n\r\n"); err != nil {
		c.Close()
		out.Close()
		return
	}
	_ = c.SetDeadline(time.Time{})
	join(&prefixed{Conn: c, rest: buffered(in)}, out)
}

// saidPlain passes a request without encryption on, for a registry that is served so.
func (n *network) saidPlain(c net.Conn, in *bufio.Reader, req *http.Request) {
	host, port, err := target(req.Host, webPort)
	if err != nil {
		answer(c, http.StatusBadRequest, "This is no address: "+req.Host)
		return
	}
	out, err := n.proxy.dial(context.Background(), host, port)
	if err != nil {
		n.sayRefused(c, err)
		return
	}
	defer out.Close()
	defer c.Close()
	_ = c.SetDeadline(time.Time{})
	req.Header.Del("Proxy-Connection")
	req.Close = true
	if req.Write(out) != nil {
		return
	}
	res, err := http.ReadResponse(bufio.NewReader(out), req)
	if err != nil {
		answer(c, http.StatusBadGateway, host+" ended the connection.")
		return
	}
	defer res.Body.Close()
	res.Close = true
	_ = res.Write(c)
}

func (n *network) sayRefused(c net.Conn, err error) {
	var no *refusal
	if errors.As(err, &no) {
		if n.onRefused != nil {
			n.onRefused(no)
		}
		answer(c, http.StatusForbidden, no.Error())
		return
	}
	answer(c, http.StatusBadGateway, "The workspace's way to the internet does not answer: "+err.Error())
}

// refuseWeb reads the request of a program in a container and answers it with the reason.
func refuseWeb(c net.Conn, no *refusal) {
	_ = c.SetDeadline(time.Now().Add(askWithin))
	if _, err := http.ReadRequest(bufio.NewReader(c)); err != nil {
		c.Close()
		return
	}
	answer(c, http.StatusForbidden, no.Error())
}

// answer puts the sentence into the status line as well, since that is what a client repeats of the answer to a CONNECT.
func answer(c net.Conn, status int, text string) {
	line := strings.Map(func(r rune) rune {
		if r < ' ' || r == 0x7f {
			return ' '
		}
		return r
	}, text)
	_, _ = io.WriteString(c, "HTTP/1.1 "+strconv.Itoa(status)+" "+line+"\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: "+strconv.Itoa(len(text)+1)+"\r\nConnection: close\r\n\r\n"+text+"\n")
	_ = closeWrite(c)
	_, _ = io.Copy(io.Discard, io.LimitReader(c, 64<<10))
	c.Close()
}

func target(authority string, usual uint16) (string, uint16, error) {
	host, text, err := net.SplitHostPort(authority)
	if err != nil {
		return strings.Trim(authority, "[]"), usual, nil
	}
	port, err := strconv.ParseUint(text, 10, 16)
	if err != nil || port == 0 || host == "" {
		return "", 0, errors.New("not an address")
	}
	return host, uint16(port), nil
}

func buffered(in *bufio.Reader) []byte {
	rest, _ := in.Peek(in.Buffered())
	return append([]byte(nil), rest...)
}
