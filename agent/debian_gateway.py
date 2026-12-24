"""Run from SSH stdin with python3 -B -u -. No installation or privileged commands."""
import json
import os
import platform
import subprocess
import sys
import time
from pathlib import Path


def read(path):
    try:
        return Path(path).read_text(errors="replace").strip()
    except OSError:
        return ""


def number(path):
    value = read(path)
    return int(value) if value.isdigit() else None


def ip(*args):
    return subprocess.check_output(["ip", "-4", *args], text=True, timeout=2)


def interfaces():
    addresses = json.loads(ip("-j", "addr", "show"))
    ips = {a["local"]: link["ifname"] for link in addresses for a in link["addr_info"]}
    lan = ips[sys.argv[1]]
    routes = json.loads(ip("-j", "route", "show", "table", "all", "default"))
    primary = next((r["dev"] for r in routes if r.get("table", "main") == "main" and "dev" in r), None)
    roles = {r["dev"]: "WAN2" for r in routes if "dev" in r}
    if primary:
        roles[primary] = "WAN1"
    roles[lan] = "LAN"
    return lan, roles, next((addr for addr, name in ips.items() if name == primary), "")


def port(name, role):
    base = Path("/sys/class/net") / name
    return dict(name=name, role=role, state=read(base / "operstate"),
                speed=number(base / "speed"), duplex=read(base / "duplex").capitalize(),
                rx=number(base / "statistics/rx_bytes"), tx=number(base / "statistics/tx_bytes"),
                crc=number(base / "statistics/rx_crc_errors"))


previous = {}


def cpu(line):
    name, *fields = line.split()
    ticks = list(map(int, fields[:8]))
    total, idle = sum(ticks), ticks[3] + ticks[4]
    old, old_idle = previous.get(name, (total, idle))
    previous[name] = total, idle
    if total > old and idle >= old_idle:
        return round(100 * (1 - (idle - old_idle) / (total - old)), 1)


model = read("/sys/class/dmi/id/product_name") or platform.node()
processor = next((s.split(":", 1)[1].strip() for s in read("/proc/cpuinfo").splitlines()
                  if s.startswith("model name")), "")
release = next((s.split("=", 1)[1].strip('"') for s in read("/etc/os-release").splitlines()
                if s.startswith("PRETTY_NAME=")), "")
bindings = Path.home() / "macip.txt"
bindings_day = int(sys.argv[2])
while True:
    lan, roles, wan = interfaces()
    ports = [port(name, role) for name, role in sorted(roles.items())]
    mem = {s.split(":")[0]: int(s.split()[1]) for s in read("/proc/meminfo").splitlines()}
    usage = [cpu(s) for s in read("/proc/stat").splitlines() if s.startswith("cpu")]
    system = dict(host=model, cpuModel=processor, osVersion=release, kernelVersion=platform.release(),
                  lanIp=sys.argv[1], wanIp=wan, cpuPct=usage[0], cpuCores=usage[1:5],
                  uptimeSec=int(float(read("/proc/uptime").split()[0])), load1=os.getloadavg()[0],
                  memTotalGb=round(mem["MemTotal"] / 1048576, 1),
                  memUsedGb=round((mem["MemTotal"] - mem["MemAvailable"]) / 1048576, 1),
                  conntrackCount=number("/proc/sys/net/netfilter/nf_conntrack_count"))
    sample = dict(system=system, ports=ports, lan=lan,
                  leases=read("/var/lib/misc/dnsmasq.leases"),
                  neighbors=ip("neigh", "show", "dev", lan))
    today = int(time.strftime("%Y%m%d"))
    if today != bindings_day:
        bindings_day = today
        sample["bindingsDay"] = today
        try:
            sample["macip"] = read(bindings) if bindings.is_file() and bindings.stat().st_size <= 65536 else ""
        except OSError:
            sample["macip"] = ""
    try:
        print(json.dumps(sample))
    except BrokenPipeError:
        break
    time.sleep(2)
