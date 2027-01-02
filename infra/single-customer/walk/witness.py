# The packets that leave the machine (network.ts): one line in the gateway's log for each new pair of address and port, whatever listens there and whether or not
# anybody answers. TCP counts when a connection begins; everything else counts with its first packet.
import json, socket, struct, sys, time

CARD, LOG = sys.argv[1:3]
NAMES = {1: "icmp", 6: "tcp", 17: "udp", 58: "icmp6"}
SENT = 4  # PACKET_OUTGOING
link = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.ntohs(0x0003))
link.bind((CARD, 0))
seen = set()


def note(proto, target, port):
    if (proto, target, port) in seen:
        return
    seen.add((proto, target, port))
    with open(LOG, "a") as log:
        log.write(json.dumps({"kind": "packet", "proto": proto, "to": target, "name": None, "port": port, "at": int(time.time() * 1000)}) + "\n")


while True:
    frame, (_, _, kind, _, _) = link.recvfrom(65535)
    if kind != SENT:
        continue
    family, body = struct.unpack("!H", frame[12:14])[0], frame[14:]
    if family == 0x0800 and len(body) >= 20:
        proto, size, target = body[9], (body[0] & 15) * 4, socket.inet_ntoa(body[16:20])
    elif family == 0x86DD and len(body) >= 40:
        proto, size, target = body[6], 40, socket.inet_ntop(socket.AF_INET6, body[24:40])
        if target.startswith("ff02:"):  # neighbours on the same wire
            continue
    else:
        continue
    rest = body[size:]
    if proto == 6:
        if len(rest) >= 14 and rest[13] & 0x12 == 0x02:  # a connection that begins: SYN without ACK
            note("tcp", target, struct.unpack("!H", rest[2:4])[0])
    elif proto == 17 and len(rest) >= 4:
        note("udp", target, struct.unpack("!H", rest[2:4])[0])
    else:
        note(NAMES.get(proto, str(proto)), target, 0)
