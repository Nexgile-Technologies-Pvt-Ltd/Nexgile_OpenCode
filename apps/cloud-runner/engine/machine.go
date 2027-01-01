package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// settings is the one line that `machine` reads first from its standard input.
type settings struct {
	Kernel string `json:"kernel"`
	// The file that is the machine's disk, and how large it is
	Disk    string `json:"disk"`
	DiskMiB int    `json:"diskMiB"`
	// Of the workspace's memory and processors
	MemoryMiB int `json:"memoryMiB"`
	CPUs      int `json:"cpus"`
	// The workspace's proxy: http://[user:password@]host:port
	Proxy string `json:"proxy"`
	// A folder of its own for the socket of the Docker API, api.sock
	Sockets string `json:"sockets"`
	// Where the open ports of the containers are told, a file for each, and reached: ports.sock ("PORT <n>")
	Ports string `json:"ports"`
	// A file of certificates that Docker trusts instead of the system's, behind a proxy that looks into TLS
	Certificates string `json:"certificates,omitempty"`
}

// order is every further line: what the workspace asks of `machine`.
type order struct {
	Stop int `json:"stop,omitempty"`
}

// told is a line of the standard output.
type told struct {
	Event   string   `json:"event"`
	Ports   *[]int   `json:"ports,omitempty"`
	Usage   *usage   `json:"usage,omitempty"`
	Refused *refusal `json:"refused,omitempty"`
	Failed  string   `json:"failed,omitempty"`
	Ms      int64    `json:"ms,omitempty"`
}

const (
	bootLimit   = 60 * time.Second
	stopSeconds = 10
	// Between a port's file and the answer to who started the container: the sandboxes see the file and listen
	portsSettle = 40 * time.Millisecond
	freeEvery   = 2 * time.Second
)

type machine struct {
	s       settings
	out     *lines
	net     *network
	kernel  *exec.Cmd
	console *tail
	control *lines
	started time.Time

	ports map[int]bool
}

func runMachine(in io.Reader, out io.Writer) error {
	reader := bufio.NewReader(in)
	line, err := reader.ReadBytes('\n')
	if err != nil {
		return errors.New("no settings on the standard input")
	}
	m := &machine{out: &lines{w: out}, ports: map[int]bool{}, console: &tail{max: 8 << 10}, started: time.Now()}
	if err := json.Unmarshal(line, &m.s); err != nil {
		return fmt.Errorf("the settings: %w", err)
	}
	err = m.run(reader)
	if err != nil {
		_ = m.out.say(told{Event: "failed", Failed: err.Error()})
	}
	_ = m.out.say(told{Event: "ended"})
	return err
}

func (m *machine) run(in io.Reader) error {
	p, err := newProxy(m.s.Proxy)
	if err != nil {
		return err
	}
	if err := prepareDisk(m.s.Disk, int64(m.s.DiskMiB)<<20); err != nil {
		return err
	}
	pair, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_SEQPACKET|syscall.SOCK_CLOEXEC, 0)
	if err != nil {
		return err
	}
	for _, fd := range pair {
		_ = syscall.SetsockoptInt(fd, syscall.SOL_SOCKET, syscall.SO_SNDBUF, 4<<20)
		_ = syscall.SetsockoptInt(fd, syscall.SOL_SOCKET, syscall.SO_RCVBUF, 4<<20)
	}
	if m.net, err = newNetwork(pair[0], p, func(r *refusal) { _ = m.out.say(told{Event: "refused", Refused: r}) }); err != nil {
		return err
	}
	if err := m.startKernel(os.NewFile(uintptr(pair[1]), "card")); err != nil {
		return err
	}
	gone := make(chan error, 1)
	go func() { gone <- m.kernel.Wait() }()
	defer m.kernel.Process.Kill()

	ready := make(chan error, 1)
	go m.follow(ready)
	select {
	case err := <-ready:
		if err != nil {
			return m.with(err)
		}
	case err := <-gone:
		return m.with(endedBy("the small machine ended while it started", err))
	case <-time.After(bootLimit):
		return m.with(errors.New("the small machine did not start in time"))
	}
	api, err := listenUnix(filepath.Join(m.s.Sockets, "api.sock"))
	if err != nil {
		return err
	}
	ports, err := listenUnix(filepath.Join(m.s.Ports, "ports.sock"))
	if err != nil {
		return err
	}
	go serve(ports, func(c net.Conn) { m.pass(c, inboundPort) })
	go serve(api, func(c net.Conn) { m.pass(c, apiPort) })
	_ = m.out.say(told{Event: "ready", Ms: time.Since(m.started).Milliseconds()})

	orders := make(chan order, 4)
	go func() {
		eachLine(in, func(o order) { orders <- o })
		orders <- order{Stop: stopSeconds}
	}()
	free := time.NewTicker(freeEvery)
	defer free.Stop()
	for {
		select {
		case <-free.C:
			m.tellFree()
		case o := <-orders:
			if o.Stop == 0 {
				continue
			}
			_ = m.control.say(toGuest{Stop: o.Stop})
			select {
			case <-gone:
			case <-time.After(time.Duration(o.Stop+5) * time.Second):
				return m.with(errors.New("the small machine did not stop in time"))
			}
			return nil
		case err := <-gone:
			return m.with(endedBy("the small machine ended", err))
		}
	}
}

// endedBy says in the first line what a person can use, and in the second one how the kernel's process ended. It is killed from
// outside when the workspace has no memory left: the machine's process is the largest one.
func endedBy(what string, ended error) error {
	var code *exec.ExitError
	if !errors.As(ended, &code) {
		return errors.New(what)
	}
	if state, ok := code.Sys().(syscall.WaitStatus); ok && state.Signaled() && state.Signal() == syscall.SIGKILL {
		what = "most likely the workspace had no memory left"
	}
	return fmt.Errorf("%s\nkernel: %w", what, code)
}

// with adds the last words of the machine, which the runner writes down for an administrator.
func (m *machine) with(err error) error {
	if text := m.console.String(); text != "" {
		return fmt.Errorf("%w\n%s", err, text)
	}
	return err
}

func (m *machine) startKernel(card *os.File) error {
	defer card.Close()
	own := filepath.Join(m.s.Sockets, "kernel")
	if err := os.MkdirAll(own, 0o700); err != nil {
		return err
	}
	args := []string{
		"mem=" + strconv.Itoa(m.s.MemoryMiB) + "M", "ncpus=" + strconv.Itoa(max(1, m.s.CPUs)), "seccomp=on",
		"rootfstype=hostfs", "rootflags=/", "rw", "init=" + engineFolder + "/bin/nexgile-engine",
		"ubd0=" + m.s.Disk, "vec0:transport=fd,fd=3,depth=128,mac=" + guestMAC,
		"con=null", "con0=null,fd:1", "con1=null", "quiet", "panic=-1", "hostname=docker",
		"uml_dir=" + own + "/", "umid=engine",
	}
	args = append(args, hideVariable+"="+filepath.Dir(m.s.Disk))
	if m.s.Certificates != "" {
		args = append(args, certificatesVariable+"="+m.s.Certificates)
	}
	m.kernel = exec.Command(m.s.Kernel, append(args, "--", "guest")...)
	m.kernel.ExtraFiles = []*os.File{card}
	m.kernel.Stdout, m.kernel.Stderr = m.console, m.console
	m.kernel.Env = []string{"PATH=/usr/bin:/bin", "HOME=" + own, "TMPDIR=" + own}
	m.kernel.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGKILL}
	return m.kernel.Start()
}

// follow speaks with `guest` until the machine ends.
func (m *machine) follow(ready chan<- error) {
	c, err := m.dial(controlPort, bootLimit)
	if err != nil {
		ready <- err
		return
	}
	m.control = &lines{w: c}
	m.tellFree()
	eachLine(c, func(g fromGuest) {
		if g.Ports != nil {
			if m.openPorts(*g.Ports) {
				time.Sleep(portsSettle)
			}
			_ = m.control.say(toGuest{Told: g.Tell})
		}
		if g.Free {
			m.tellFree()
		}
		if g.Usage != nil {
			_ = m.out.say(told{Event: "usage", Usage: g.Usage})
		}
		if g.Ready {
			ready <- nil
		}
		if g.Failed != "" {
			select {
			case ready <- errors.New(g.Failed):
			default:
				_ = m.out.say(told{Event: "failed", Failed: g.Failed})
			}
		}
	})
}

// dial tries until the machine answers: `guest` listens some hundred milliseconds after the kernel's start.
func (m *machine) dial(port uint16, within time.Duration) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(context.Background(), within)
	defer cancel()
	for {
		one, stop := context.WithTimeout(ctx, 500*time.Millisecond)
		c, err := m.net.dialGuest(one, port)
		stop()
		if err == nil {
			return c, nil
		}
		select {
		case <-ctx.Done():
			return nil, err
		case <-time.After(20 * time.Millisecond):
		}
	}
}

func (m *machine) pass(c net.Conn, port uint16) {
	to, err := m.dial(port, 5*time.Second)
	if err != nil {
		c.Close()
		return
	}
	join(c, to)
}

func (m *machine) tellFree() {
	if free, err := freeSpace(m.s.Disk); err == nil {
		_ = m.control.say(toGuest{Free: &free})
	}
}

// openPorts makes the folder of the ports say what is open now, and returns whether there is a new one.
func (m *machine) openPorts(now []int) bool {
	wanted, isNew := map[int]bool{}, false
	for _, port := range now {
		wanted[port] = true
		if !m.ports[port] {
			isNew = true
			_ = os.WriteFile(filepath.Join(m.s.Ports, strconv.Itoa(port)), nil, 0o644)
		}
	}
	for port := range m.ports {
		if !wanted[port] {
			_ = os.Remove(filepath.Join(m.s.Ports, strconv.Itoa(port)))
		}
	}
	m.ports = wanted
	_ = m.out.say(told{Event: "ports", Ports: &now})
	return isNew
}

var errBroken = errors.New("Docker's part of the disk cannot be read any more. Delete Docker's images, containers and volumes under Settings, Environment to begin again.")

func listenUnix(path string) (net.Listener, error) {
	_ = os.Remove(path)
	l, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	return l, os.Chmod(path, 0o600)
}

// prepareDisk makes the file when there is none, repairs what a kill left behind, and lets it grow. A file with holes: it takes
// the space of what is in it.
func prepareDisk(path string, size int64) error {
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		fresh := path + ".new"
		_ = os.Remove(fresh)
		f, err := os.OpenFile(fresh, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o600)
		if err != nil {
			return err
		}
		if err = f.Truncate(size); err != nil {
			f.Close()
			return err
		}
		f.Close()
		// No blocks kept back for an administrator, and no writing of empty tables ahead
		if err := tool("mke2fs", "-q", "-F", "-t", "ext4", "-m", "0", "-E", "lazy_itable_init=1,lazy_journal_init=1,discard", fresh); err != nil {
			return err
		}
		return os.Rename(fresh, path)
	}
	if err != nil {
		return err
	}
	// Milliseconds after an ordinary end. After a kill it writes down what the journal has, and `-y` is for the rest
	if tool("e2fsck", "-p", path) != nil && tool("e2fsck", "-y", "-f", path) != nil {
		return errBroken
	}
	if info.Size() >= size {
		return nil
	}
	// Larger than before (a disk never becomes smaller: what is on it may need the room)
	if err := tool("e2fsck", "-p", "-f", path); err != nil {
		return err
	}
	if err := os.Truncate(path, size); err != nil {
		return err
	}
	return tool("resize2fs", path)
}

func tool(name string, args ...string) error {
	for _, folder := range []string{"/usr/sbin", "/sbin"} {
		if _, err := os.Stat(filepath.Join(folder, name)); err == nil {
			name = filepath.Join(folder, name)
			break
		}
	}
	out, err := exec.Command(name, args...).CombinedOutput()
	var code *exec.ExitError
	// e2fsck ends with 1 when it repaired something, and with 2 when a disk in use should be mounted again
	if errors.As(err, &code) && strings.HasSuffix(name, "e2fsck") && code.ExitCode() <= 2 {
		return nil
	}
	if err != nil {
		return fmt.Errorf("%s: %w: %s", filepath.Base(name), err, strings.TrimSpace(string(out)))
	}
	return nil
}

// tail keeps the end of what was written.
type tail struct {
	mu  sync.Mutex
	b   []byte
	max int
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.b = append(t.b, p...)
	if over := len(t.b) - t.max; over > 0 {
		t.b = append(t.b[:0], t.b[over:]...)
	}
	return len(p), nil
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.TrimSpace(string(t.b))
}
