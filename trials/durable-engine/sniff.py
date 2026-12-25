"""Test 4: names every address and every DNS name that leaves a container of the bridge given. Stops on SIGTERM."""
import json, signal, socket, struct, sys
subnet = sys.argv[1]
def inside(ip): return ip.startswith(subnet)
seen, names = {}, {}
def stop(*_):
    print(json.dumps({"packetsTo": seen, "dnsQuestions": names})); sys.exit(0)
signal.signal(signal.SIGTERM, stop); signal.signal(signal.SIGINT, stop)
s = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.ntohs(3)); # not bound: it hears every interface, so also the pairs of the containers
while True:
    p = s.recv(65535)
    if struct.unpack('!H', p[12:14])[0] != 0x0800: continue
    ihl = (p[14] & 15) * 4; proto = p[23]; dst = socket.inet_ntoa(p[30:34]); l4 = p[14 + ihl:]
    if proto not in (6, 17) or not inside(socket.inet_ntoa(p[26:30])): continue
    port = struct.unpack('!H', l4[2:4])[0]
    if proto == 17 and port == 53:
        q, i, labels = l4[8:], 12, []
        while i < len(q) and q[i]: labels.append(q[i + 1:i + 1 + q[i]].decode('ascii', 'replace')); i += q[i] + 1
        n = '.'.join(labels); names[n] = names.get(n, 0) + 1
    where = 'inside the network' if inside(dst) else f'{dst}:{port}'
    seen[where] = seen.get(where, 0) + 1
