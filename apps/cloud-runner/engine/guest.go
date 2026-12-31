package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

const (
	engineFolder  = "/opt/nexgile/engine"
	diskFolder    = engineFolder + "/disk"
	dockerSocket  = "/run/docker.sock"
	engineSocket  = "/run/nexgile/engine.sock"
	startLimit    = 60 * time.Second
	lookEvery     = 250 * time.Millisecond
	toldLimit     = 2 * time.Second
	maxThreads    = 4000
	engineMemory  = 192 << 10 // KiB that containers cannot take: the engine without work uses 130 MiB
	usageEvery    = 5 * time.Second
	inboundLine   = 32
	inboundWithin = 5 * time.Second
)

// runGuest is the first process of the small machine. Its root folder is the workspace's own, as the commands see it, read
// only where they cannot write; what Docker keeps is on the machine's disk.
func runGuest() error {
	g := &guest{docker: &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "unix", engineSocket)
	}}}, ended: make(chan struct{}), looks: make(chan chan struct{}, 16)}
	g.free.Store(-1)
	err := g.run()
	if err != nil {
		fmt.Fprintln(os.Stderr, "nexgile-engine:", err)
		g.say(fromGuest{Failed: err.Error()})
		time.Sleep(200 * time.Millisecond)
	}
	syscall.Sync()
	_ = syscall.Unmount(diskFolder, 0)
	syscall.Sync()
	return syscall.Reboot(syscall.LINUX_REBOOT_CMD_POWER_OFF)
}

type guest struct {
	docker  *http.Client
	control *lines
	daemon  *exec.Cmd
	ended   chan struct{}
	// What is free on the workspace's disk, and how often it was told
	free  atomic.Int64
	frees atomic.Int64

	// The ports that were told last, with which number, the last number that was answered, and who waits for the next answer
	ports          []int
	number, answer int
	looks          chan chan struct{}
	waiting        []chan struct{}
}

func (g *guest) say(m fromGuest) {
	if g.control != nil {
		_ = g.control.say(m)
	}
}

func (g *guest) run() error {
	// They lie in a folder that the machine's own /tmp or /run covers in a moment
	certificates, err := readCertificates(os.Getenv(certificatesVariable))
	if err != nil {
		return err
	}
	if err := mountAll(); err != nil {
		return err
	}
	if err := keepCertificates(certificates, "/run/certificates.pem"); err != nil {
		return err
	}
	if err := networkUp(); err != nil {
		return fmt.Errorf("the network card: %w", err)
	}
	control, err := listenOnCard(controlPort)
	if err != nil {
		return err
	}
	inbound, err := listenOnCard(inboundPort)
	if err != nil {
		return err
	}
	outside, err := listenOnCard(apiPort)
	if err != nil {
		return err
	}
	c, err := control.Accept()
	if err != nil {
		return err
	}
	g.control = &lines{w: c}
	asked := make(chan toGuest, 16)
	go func() {
		eachLine(c, func(m toGuest) { asked <- m })
		// Nobody is there any more
		asked <- toGuest{Stop: 1}
	}()
	if err := g.startDocker(); err != nil {
		return err
	}
	go serve(inbound, serveInbound)
	inside, err := net.Listen("unix", dockerSocket)
	if err != nil {
		return err
	}
	passed := (&api{socket: engineSocket, room: g.room, newRoom: g.newRoom, portsTold: g.portsTold}).handler()
	go serveAPI(outside, passed)
	go serveAPI(inside, passed)
	g.look(nil)
	g.say(fromGuest{Ready: true})
	return g.follow(asked)
}

func (g *guest) follow(asked <-chan toGuest) error {
	look, tell := time.NewTicker(lookEvery), time.NewTicker(usageEvery)
	defer look.Stop()
	defer tell.Stop()
	for {
		select {
		case m := <-asked:
			if m.Free != nil {
				g.free.Store(*m.Free)
				g.frees.Add(1)
				keepBack(*m.Free)
			}
			if m.Told != 0 {
				g.answer = m.Told
				g.answered()
			}
			if m.Stop != 0 {
				g.stopDocker(time.Duration(m.Stop) * time.Second)
				return nil
			}
		case <-look.C:
			g.look(nil)
		case done := <-g.looks:
			g.look(done)
		case <-tell.C:
			g.tellUsage()
		case <-g.ended:
			return errors.New("Docker ended by itself: " + lastLines("/run/dockerd.log", 5))
		}
	}
}

// certificatesVariable names the file of authorities, to `guest` as to every program in Go.
const certificatesVariable = "SSL_CERT_FILE"

// readCertificates reads the file that the runner made: all authorities that a registry's certificate may come from.
func readCertificates(file string) ([]byte, error) {
	if file == "" {
		return nil, nil
	}
	all, err := os.ReadFile(file)
	if err != nil {
		return nil, fmt.Errorf("the certificates: %w", err)
	}
	return all, nil
}

// keepCertificates writes them to a place that Docker can read, and names it to Docker.
func keepCertificates(all []byte, file string) error {
	if all == nil {
		return nil
	}
	if err := os.WriteFile(file, all, 0o644); err != nil {
		return fmt.Errorf("the certificates: %w", err)
	}
	return os.Setenv(certificatesVariable, file)
}

func mountAll() error {
	type m struct {
		what, where, kind string
		flags             uintptr
		data              string
	}
	const plain = syscall.MS_NOSUID | syscall.MS_NODEV
	for _, x := range []m{
		{"proc", "/proc", "proc", plain | syscall.MS_NOEXEC, ""},
		{"sysfs", "/sys", "sysfs", plain | syscall.MS_NOEXEC, ""},
		{"dev", "/dev", "devtmpfs", syscall.MS_NOSUID, "mode=755"},
		{"devpts", "/dev/pts", "devpts", syscall.MS_NOSUID | syscall.MS_NOEXEC, "ptmxmode=666,mode=620"},
		{"shm", "/dev/shm", "tmpfs", plain, "mode=1777"},
		{"run", "/run", "tmpfs", plain, "mode=755"},
		{"tmp", "/tmp", "tmpfs", plain, "mode=1777"},
		{"cgroup2", "/sys/fs/cgroup", "cgroup2", plain | syscall.MS_NOEXEC, ""},
	} {
		if x.where == "/dev/pts" || x.where == "/dev/shm" {
			_ = os.Mkdir(x.where, 0o755)
		}
		if err := syscall.Mount(x.what, x.where, x.kind, x.flags, x.data); err != nil && !errors.Is(err, syscall.EBUSY) {
			return fmt.Errorf("mount %s: %w", x.where, err)
		}
	}
	for name, to := range map[string]string{"/dev/fd": "/proc/self/fd", "/dev/stdin": "/proc/self/fd/0", "/dev/stdout": "/proc/self/fd/1", "/dev/stderr": "/proc/self/fd/2"} {
		_ = os.Symlink(to, name)
	}
	// discard: what Docker deletes leaves the workspace's disk too
	if err := syscall.Mount("/dev/ubda", diskFolder, "ext4", syscall.MS_NOATIME|syscall.MS_NODEV, "discard"); err != nil {
		return fmt.Errorf("the disk: %w", err)
	}
	// Docker's own disk as one file: a container has no use for it
	for _, folder := range hiddenFolders() {
		if err := syscall.Mount("hidden", folder, "tmpfs", plain|syscall.MS_RDONLY, "size=4k,mode=755"); err != nil {
			return fmt.Errorf("hide %s: %w", folder, err)
		}
	}
	if err := os.WriteFile("/run/resolv.conf", []byte("nameserver "+hostAddress.String()+"\n"), 0o644); err != nil {
		return err
	}
	if err := syscall.Mount("/run/resolv.conf", "/etc/resolv.conf", "", syscall.MS_BIND, ""); err != nil {
		return fmt.Errorf("mount /etc/resolv.conf: %w", err)
	}
	return nil
}

// networkUp gives the card its address, as `ip addr add`, `ip link set up` and `ip route add default` do.
func networkUp() error {
	s, err := syscall.Socket(syscall.AF_INET, syscall.SOCK_DGRAM|syscall.SOCK_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer syscall.Close(s)
	call := func(what uintptr, arg unsafe.Pointer) error {
		if _, _, e := syscall.Syscall(syscall.SYS_IOCTL, uintptr(s), what, uintptr(arg)); e != 0 {
			return e
		}
		return nil
	}
	type request struct {
		name [16]byte
		addr syscall.RawSockaddrInet4
		_    [8]byte
	}
	type flags struct {
		name  [16]byte
		flags uint16
		_     [22]byte
	}
	up := func(card string) error {
		f := flags{flags: syscall.IFF_UP | syscall.IFF_RUNNING}
		copy(f.name[:], card)
		return call(syscall.SIOCSIFFLAGS, unsafe.Pointer(&f))
	}
	set := func(what uintptr, a [4]byte) error {
		r := request{addr: syscall.RawSockaddrInet4{Family: syscall.AF_INET, Addr: a}}
		copy(r.name[:], cardName)
		return call(what, unsafe.Pointer(&r))
	}
	if err := up("lo"); err != nil {
		return err
	}
	if err := set(syscall.SIOCSIFADDR, guestAddress.As4()); err != nil {
		return err
	}
	if err := set(syscall.SIOCSIFNETMASK, [4]byte{255, 255, 255, 252}); err != nil {
		return err
	}
	if err := up(cardName); err != nil {
		return err
	}
	route := struct {
		_                 uint64
		dst, gateway, net syscall.RawSockaddrInet4
		flags             uint16
		_                 [54]byte
	}{
		dst:     syscall.RawSockaddrInet4{Family: syscall.AF_INET},
		gateway: syscall.RawSockaddrInet4{Family: syscall.AF_INET, Addr: hostAddress.As4()},
		net:     syscall.RawSockaddrInet4{Family: syscall.AF_INET},
		flags:   syscall.RTF_UP | syscall.RTF_GATEWAY,
	}
	if err := call(syscall.SIOCADDRT, unsafe.Pointer(&route)); err != nil {
		return err
	}
	return os.WriteFile("/proc/sys/net/ipv4/ip_forward", []byte("1"), 0)
}

const cardName = "vec0"

func listenOnCard(port int) (net.Listener, error) {
	var failed error
	lc := net.ListenConfig{Control: func(_, _ string, raw syscall.RawConn) error {
		if err := raw.Control(func(fd uintptr) {
			failed = syscall.SetsockoptString(int(fd), syscall.SOL_SOCKET, syscall.SO_BINDTODEVICE, cardName)
		}); err != nil {
			return err
		}
		return failed
	}}
	l, err := lc.Listen(context.Background(), "tcp4", net.JoinHostPort(guestAddress.String(), strconv.Itoa(port)))
	return fromOutside{l}, err
}

// fromOutside turns away who is not `machine`: a container with `--network host` has the card too.
type fromOutside struct{ net.Listener }

func (l fromOutside) Accept() (net.Conn, error) {
	for {
		c, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		if from, ok := c.RemoteAddr().(*net.TCPAddr); ok && from.IP.Equal(hostAddress.AsSlice()) {
			return c, nil
		}
		c.Close()
	}
}

func serve(l net.Listener, f func(net.Conn)) {
	for {
		c, err := l.Accept()
		if err != nil {
			return
		}
		go f(c)
	}
}

// serveInbound speaks what the sandbox's bridge of a dev server speaks (packages/shared/src/sandbox/bridge-script.ts).
func serveInbound(c net.Conn) {
	_ = c.SetReadDeadline(time.Now().Add(inboundWithin))
	in := bufio.NewReaderSize(c, 4096)
	line, err := in.ReadSlice('\n')
	port, no := 0, err != nil || len(line) > inboundLine
	if !no {
		port, err = strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(string(line), "PORT "), "\n"))
		no = err != nil || port < 1 || port > 65535
	}
	if no {
		c.Close()
		return
	}
	_ = c.SetReadDeadline(time.Time{})
	var to net.Conn
	for _, host := range []string{"127.0.0.1", "::1"} {
		if to, err = net.DialTimeout("tcp", net.JoinHostPort(host, strconv.Itoa(port)), inboundWithin); err == nil {
			break
		}
	}
	if err != nil {
		_, _ = io.WriteString(c, "ERR\n")
		c.Close()
		return
	}
	if _, err := io.WriteString(c, "OK\n"); err != nil {
		c.Close()
		to.Close()
		return
	}
	rest, _ := in.Peek(in.Buffered())
	join(&prefixed{Conn: c, rest: append([]byte(nil), rest...)}, to)
}

func (g *guest) startDocker() error {
	// Every process of a container asks for memory; the machine has no swap
	_ = os.WriteFile("/proc/sys/vm/overcommit_memory", []byte("1"), 0)
	_ = os.WriteFile("/proc/sys/kernel/threads-max", []byte(strconv.Itoa(maxThreads)), 0)
	if err := limitContainers("/sys/fs/cgroup", "/proc/meminfo"); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(engineSocket), 0o700); err != nil {
		return err
	}
	log, err := os.Create("/run/dockerd.log")
	if err != nil {
		return err
	}
	args := []string{
		"--data-root", diskFolder + "/docker", "--exec-root", "/run/docker", "--pidfile", "/run/docker.pid", "-H", "unix://" + engineSocket,
		"--firewall-backend", "nftables", "--userland-proxy=false", "--host-gateway-ip", hostAddress.String(),
		"--log-opt", "max-size=10m", "--log-opt", "max-file=3", "--shutdown-timeout", "8",
		// An image once, unpacked: the other store keeps the packed layers beside it, for which a workspace's disk has no room
		"--feature", "containerd-snapshotter=false",
	}
	said := "http://" + net.JoinHostPort(hostAddress.String(), strconv.Itoa(saidPort))
	g.daemon = exec.Command(engineFolder+"/bin/dockerd", args...)
	g.daemon.Env = append(os.Environ(), "PATH="+engineFolder+"/bin:"+engineFolder+"/libexec:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", "HOME=/run", "DOCKER_TMPDIR="+diskFolder+"/tmp",
		// One thread for its Go code: handing work between processors costs so much in this kernel that images load half as fast with four
		"GOMAXPROCS=1", "HTTPS_PROXY="+said, "HTTP_PROXY="+said, "NO_PROXY=localhost,127.0.0.1")
	_ = os.RemoveAll(diskFolder + "/tmp")
	_ = os.MkdirAll(diskFolder+"/tmp", 0o700)
	g.daemon.Stdout, g.daemon.Stderr = log, log
	if err := g.daemon.Start(); err != nil {
		return err
	}
	go reap(g.daemon.Process.Pid, g.ended)
	for until := time.Now().Add(startLimit); time.Now().Before(until); {
		if res, err := g.docker.Get("http://docker/_ping"); err == nil {
			res.Body.Close()
			if res.StatusCode == http.StatusOK {
				return nil
			}
		}
		select {
		case <-g.ended:
			return errors.New("Docker did not start: " + lastLines("/run/dockerd.log", 5))
		case <-time.After(20 * time.Millisecond):
		}
	}
	return errors.New("Docker did not start in time: " + lastLines("/run/dockerd.log", 5))
}

// limitContainers keeps memory for the engine: a container that wants all there is ends by itself, at once. Without this the
// machine looks for memory everywhere first, also in the engine's own programs, and stands still for that long.
func limitContainers(groups, memory string) error {
	text, err := os.ReadFile(memory)
	if err != nil {
		return err
	}
	var total int
	if _, err := fmt.Sscanf(string(text), "MemTotal: %d kB", &total); err != nil {
		return fmt.Errorf("the size of the memory: %w", err)
	}
	if err := os.WriteFile(groups+"/cgroup.subtree_control", []byte("+memory"), 0o644); err != nil {
		return err
	}
	if err := os.MkdirAll(groups+"/docker", 0o755); err != nil {
		return err
	}
	return os.WriteFile(groups+"/docker/memory.max", []byte(strconv.Itoa(max(total-engineMemory, total/2)<<10)), 0o644)
}

// reap takes the ended processes, as the first process of a machine has to, and says when the daemon is one of them.
func reap(daemon int, ended chan<- struct{}) {
	child := make(chan os.Signal, 64)
	signal.Notify(child, syscall.SIGCHLD)
	for {
		for {
			pid, err := syscall.Wait4(-1, nil, syscall.WNOHANG, nil)
			if err == syscall.EINTR {
				continue
			}
			if err != nil || pid <= 0 {
				break
			}
			if pid == daemon {
				close(ended)
			}
		}
		<-child
	}
}

func (g *guest) stopDocker(within time.Duration) {
	if g.daemon == nil || g.daemon.Process == nil {
		return
	}
	_ = g.daemon.Process.Signal(syscall.SIGTERM)
	select {
	case <-g.ended:
	case <-time.After(within):
		_ = g.daemon.Process.Kill()
	}
	// What is left of the containers would keep the disk busy
	_ = os.WriteFile("/sys/fs/cgroup/docker/cgroup.kill", []byte("1"), 0)
	_ = syscall.Kill(-1, syscall.SIGKILL)
	time.Sleep(50 * time.Millisecond)
}

// look tells which ports are open when they changed; `done` is closed when they can be reached.
func (g *guest) look(done chan struct{}) {
	if ports := openPorts("/proc/net"); g.number == 0 || !slices.Equal(ports, g.ports) {
		g.number++
		g.ports = ports
		g.say(fromGuest{Ports: &ports, Tell: g.number})
	}
	if done != nil {
		g.waiting = append(g.waiting, done)
		g.answered()
	}
}

func (g *guest) answered() {
	if g.answer < g.number {
		return
	}
	for _, done := range g.waiting {
		close(done)
	}
	g.waiting = nil
}

func (g *guest) portsTold() {
	done := make(chan struct{})
	g.looks <- done
	select {
	case <-done:
	case <-time.After(toldLimit):
	}
}

// openPorts reads the ports on which somebody listens in the machine's own network: the published ports of the containers,
// and those of containers that have no network of their own.
func openPorts(folder string) []int {
	found := []int{}
	for _, file := range []string{"tcp", "tcp6"} {
		b, err := os.ReadFile(filepath.Join(folder, file))
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(b), "\n")[1:] {
			f := strings.Fields(line)
			if len(f) < 4 || f[3] != "0A" {
				continue
			}
			_, hex, _ := strings.Cut(f[1], ":")
			if n, err := strconv.ParseUint(hex, 16, 16); err == nil && n > controlPort && !slices.Contains(found, int(n)) {
				found = append(found, int(n))
			}
		}
	}
	slices.Sort(found)
	return found
}

// room is what is left on the workspace's disk and on Docker's own.
func (g *guest) room() room {
	r := room{workspace: g.free.Load(), docker: -1}
	if free, err := freeSpace(diskFolder); err == nil {
		r.docker = free
	}
	return r
}

// newRoom is what is left now. What was deleted a moment ago leaves the workspace's disk when the journal is written.
func (g *guest) newRoom() room {
	syscall.Sync()
	since := g.frees.Load()
	g.say(fromGuest{Free: true})
	for end := time.Now().Add(time.Second); g.frees.Load() == since && time.Now().Before(end); {
		time.Sleep(5 * time.Millisecond)
	}
	return g.room()
}

const keptBackFile = "/sys/fs/ext4/ubda/reserved_clusters"

// keepBack lets Docker's disk grow by no more than the workspace's disk has room for. It is a file with holes, and may be
// larger than what is left beside it: a write that the workspace's disk refuses would break the disk in here, where a full
// disk is nothing but a sentence to the program that writes. ext4 keeps these blocks back from everybody, also from root.
func keepBack(workspace int64) {
	var fs syscall.Statfs_t
	if syscall.Statfs(diskFolder, &fs) != nil {
		return
	}
	now := strconv.FormatInt(keptBack(int64(fs.Blocks), int64(fs.Bfree), fs.Bsize, workspace, unwritten()), 10)
	if was, err := os.ReadFile(keptBackFile); err == nil && strings.TrimSpace(string(was)) != now {
		_ = os.WriteFile(keptBackFile, []byte(now), 0)
	}
}

// keptBack is how many blocks nobody may use; ext4's own number while there is room.
func keptBack(blocks, free, size, workspace, unwritten int64) int64 {
	return max(min(blocks/50, 4096), free-max(0, workspace-workspaceLeft-unwritten)/size)
}

// unwritten is what programs wrote and the disk does not have yet, in bytes.
func unwritten() int64 {
	return memoryField("Dirty") + memoryField("Writeback")
}

func memoryField(name string) int64 {
	b, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0
	}
	_, rest, _ := strings.Cut("\n"+string(b), "\n"+name+":")
	n, _ := strconv.ParseInt(strings.Fields(rest + " 0")[0], 10, 64)
	return n << 10
}

func (g *guest) tellUsage() {
	var u usage
	if res, err := g.docker.Get("http://docker/containers/json"); err == nil {
		var running []struct{}
		_ = json.NewDecoder(res.Body).Decode(&running)
		res.Body.Close()
		u.Containers = len(running)
	} else {
		u.Containers = -1
	}
	var fs syscall.Statfs_t
	if syscall.Statfs(diskFolder, &fs) == nil {
		u.DiskTotal = int64(fs.Blocks) * fs.Bsize
		u.DiskUsed = u.DiskTotal - int64(fs.Bfree)*fs.Bsize
	}
	u.MemoryTotal = memoryField("MemTotal")
	u.MemoryUsed = u.MemoryTotal - memoryField("MemAvailable")
	g.say(fromGuest{Usage: &u})
}

func lastLines(file string, n int) string {
	b, err := os.ReadFile(file)
	if err != nil {
		return err.Error()
	}
	all := strings.Split(strings.TrimSpace(string(b)), "\n")
	return strings.Join(all[max(0, len(all)-n):], "\n")
}
