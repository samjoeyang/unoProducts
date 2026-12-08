#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
hidden-camera-scanner · svc_discover.py
局域网服务发现（反偷拍排查阶段①c）：通过 UPnP/SSDP 与 mDNS 让设备「自报家门」，
并对 RTSP 服务做 OPTIONS 确认，把「端口开放」升级为「确认是摄像头/视频服务」。

原理与合规定位：
  - SSDP：向组播地址 239.255.255.250:1900 发一条 M-SEARCH，收听局域网内 UPnP 设备的
    自我宣告（这是 UPnP 标准发现流程，设备平时也在互相这么宣告）；
  - mDNS/Bonjour：向 224.0.0.251:5353 查询常见摄像头/视频相关服务类型（_rtsp._tcp、
    _axis-video._tcp 等），收听设备应答；
  - RTSP OPTIONS 确认：对发现的候选 IP 的 554/8554 端口发送一条 RTSP OPTIONS 请求
    （与端口探测同一性质的一次主动探测），读取响应 Server 头识别 RTSP 服务与厂商；
    ⚠️ 这属于主动探测，运行前须确认你对该网络的授权；
  - 不登录任何设备、不利用漏洞、不访问任何视频流；仅扫描你有权限的网络。

依赖：全部为 Python 标准库（socket / struct / urllib），零第三方依赖，免 root。
局限：组播可能被酒店网络策略拦截/隔离——「无响应 ≠ 无设备」，需与阶段①b 端口扫描
      互相印证；响应解析是尽力而为，解析失败的条目保留原始信息。

用法：
  python3 svc_discover.py [--ips 192.168.1.23,192.168.1.45] [--no-desc] [--no-rtsp]
                          [--mdns-types "_rtsp._tcp,..."] [--out svc.json]
  --ips       额外指定要做 RTSP 确认的 IP（可直接填 wifi_scan.py 发现的可疑设备）
  --no-desc   不抓取 SSDP LOCATION 描述文件（默认会 GET 一次标准描述 XML）
  --no-rtsp   跳过 RTSP OPTIONS 确认（只做被动服务发现）

输出：JSON（stdout，--out 时同时写文件）；人类可读摘要（stderr）。
平台：macOS / Windows(原生 Python) / Linux(Termux)。Python >= 3.8。
"""

import argparse
import json
import re
import socket
import struct
import sys
import time
import urllib.request

IS_WIN = sys.platform == "win32"

e = sys.stderr

# SSDP 响应/描述文件中判定摄像头相关设备的关键字（见 references/vendors_ports.md）
CAMERA_KEYWORDS = [
    "camera", "ipc", "webcam", "video", "nvr", "dvr", "surveillance", "security",
    "hikvision", "海康", "dahua", "大华", "reolink", "axis", "ezviz", "萤石",
    "imou", "乐橙", "uniview", "宇视", "foscam", "amcrest", "wyze", "vivotek",
    "hanwha", "samsung", "tp-link", "tplink", "xiaomi", "小米", "networkvideotransmitter",
    "mediaserver", "mediaserver:3", "rtsp", "onvif",
]
# 上述关键字里过于宽泛的单独排除（避免误报普通电视盒子等）——仅用于降级提示
WEAK_KEYWORDS = {"video", "mediaserver", "avtransport", "samsung", "rtsp"}

# mDNS 查询的服务类型：摄像头/视频/智能家居（HomeKit 摄像头走 _hap._tcp）
DEFAULT_MDNS_TYPES = [
    "_rtsp._tcp",
    "_axis-video._tcp",
    "_networkVideo._tcp",
    "_onvif-device._tcp",
    "_hap._tcp",
    "_googlecast._tcp",
    "_airplay._tcp",
]

RTSP_SERVER_HINTS = [
    "hikvision", "dahua", "reolink", "axis", "ezviz", "imou", "uniview",
    "foscam", "amcrest", "vivotek", "grandstream", "goke", "anyka", "ingenic",
    "hi3518", "hi3516", "realtek", "onvif", "ipcam", "camera", "rtspd",
]


def log(msg):
    print(msg, file=e)


# ---------- SSDP ----------

SSDP_ADDR = ("239.255.255.250", 1900)
MSEARCH = (
    "M-SEARCH * HTTP/1.1\r\n"
    "HOST: 239.255.255.250:1900\r\n"
    'MAN: "ssdp:discover"\r\n'
    "MX: 3\r\n"
    "ST: ssdp:all\r\n"
    "\r\n"
).encode()


def ssdp_discover(listen_s=6):
    """发送一条 M-SEARCH，收听响应。返回 [ {ip, st, usn, location, server}, ... ]"""
    results = {}
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        s.settimeout(1.0)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
        except Exception:
            pass
        s.bind(("", 0))
        ttl = struct.pack("B", 2)
        s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, ttl)
        s.sendto(MSEARCH, SSDP_ADDR)
        # MX=3 秒窗口，适当放宽
        deadline = time.time() + max(listen_s, 5)
        while time.time() < deadline:
            try:
                data, (ip, _) = s.recvfrom(4096)
            except socket.timeout:
                continue
            text = data.decode("utf-8", errors="replace")
            if not text.upper().startswith("HTTP/1.1 200"):
                continue
            headers = {}
            for line in text.splitlines()[1:]:
                if ":" in line:
                    k, _, v = line.partition(":")
                    headers[k.strip().upper()] = v.strip()
            usn = headers.get("USN", "")
            # 同一设备会为自己的每种 deviceType/serviceType 各响应一次（ST 不同），
            # 按 IP + USN 基础 UUID 去重，只保留首次（信息最全的取后续 merge）
            key = (ip, usn.split("::")[0] or usn)
            if key not in results:
                results[key] = {
                    "ip": ip,
                    "st": headers.get("ST", ""),
                    "usn": usn,
                    "location": headers.get("LOCATION", ""),
                    "server": headers.get("SERVER", ""),
                }
            else:
                rec = results[key]
                for k in ("location", "server", "st"):
                    if not rec.get(k) and headers.get(k.upper(), k):
                        rec[k] = headers.get(k.upper(), "")
        s.close()
    except Exception as ex:
        log(f"⚠️ SSDP 异常: {ex}")
    return list(results.values())


def fetch_desc(url, timeout=3):
    """抓取 SSDP LOCATION 指向的设备描述 XML（UPnP 标准流程的一部分），提取 friendlyName/deviceType。"""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "hcs-svc-discover/1.4"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            xml = r.read(64 * 1024).decode("utf-8", errors="replace")
        friendly = re.search(r"<friendlyName>(.*?)</friendlyName>", xml, re.S | re.I)
        devtype = re.search(r"<deviceType>(.*?)</deviceType>", xml, re.S | re.I)
        manufacturer = re.search(r"<manufacturer>(.*?)</manufacturer>", xml, re.S | re.I)
        return {
            "friendly_name": (friendly.group(1).strip() if friendly else ""),
            "device_type": (devtype.group(1).strip() if devtype else ""),
            "manufacturer": (manufacturer.group(1).strip() if manufacturer else ""),
        }
    except Exception:
        return {}


def classify_device(*texts):
    """合并多个文本字段做摄像头关键字命中；返回 (suspect, weak, hits)"""
    joined = " ".join(t.lower() for t in texts if t)
    hits = [k for k in CAMERA_KEYWORDS if k in joined]
    if not hits:
        return False, False, []
    weak_only = all(h in WEAK_KEYWORDS for h in hits)
    return True, weak_only, hits


# ---------- mDNS ----------

MDNS_ADDR = ("224.0.0.251", 5353)


def _enc_name(name):
    out = b""
    for label in name.rstrip(".").split("."):
        b = label.encode("idna") if not label.isascii() else label.encode()
        out += bytes([len(b)]) + b
    return out + b"\x00"


def _read_name(msg, off):
    """解析（可能压缩的）域名，返回 (name, 新偏移)。"""
    labels, jumped = [], False
    orig_off = off
    while True:
        if off >= len(msg):
            return ".", off
        length = msg[off]
        if length & 0xC0 == 0xC0:  # 压缩指针
            ptr = ((length & 0x3F) << 8) | msg[off + 1]
            if not jumped:
                orig_off = off + 2
            off = ptr
            jumped = True
            continue
        off += 1
        if length == 0:
            break
        labels.append(msg[off:off + length].decode("utf-8", errors="replace"))
        off += length
    name = ".".join(labels) + "." if labels else "."
    return name, (orig_off if jumped else off)


def mdns_query(types, listen_s=5):
    """对给定服务类型发 PTR 查询，收听多播响应。返回 [ {ip, service, instance, port, txt?}, ... ]"""
    services = []
    seen = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.5)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
        except Exception:
            pass
        mreq = struct.pack("4sL", socket.inet_aton(MDNS_ADDR[0]), socket.INADDR_ANY)
        s.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
        try:
            s.bind(("", MDNS_ADDR[1]))  # 标准 mDNS 端口，能收到发往多播组的响应
        except OSError:
            s.bind(("", 0))  # 端口被占（如 macOS mDNSResponder 常驻）则退化为随机端口
        # 逐条构造查询：每条独立 ID/QDCOUNT
        msgs = []
        for t in types:
            qname = _enc_name(t + ".local")
            msgs.append(struct.pack(">HHHHHH", 0x0000, 0x0000, 1, 0, 0, 0) + qname + struct.pack(">HH", 12, 1))
        for m in msgs:
            s.sendto(m, MDNS_ADDR)
        deadline = time.time() + listen_s
        while time.time() < deadline:
            try:
                data, (ip, _) = s.recvfrom(8192)
            except socket.timeout:
                continue
            try:
                _parse_mdns_response(data, ip, services, seen)
            except Exception:
                continue
        s.close()
    except Exception as ex:
        log(f"⚠️ mDNS 异常: {ex}")
    return services


def _parse_mdns_response(data, ip, services, seen):
    """解析 mDNS 应答中的记录（PTR/SRV/TXT），登记服务实例。"""
    if len(data) < 12:
        return
    flags = struct.unpack(">H", data[2:4])[0]
    if not (flags & 0x8000):  # 只要应答
        return
    qd, an = struct.unpack(">HH", data[4:8])
    off = 12
    for _ in range(qd):
        _, off = _read_name(data, off)
        off += 4
    for _ in range(an):
        name, off = _read_name(data, off)
        if off + 10 > len(data):
            return
        rtype, rclass, ttl, rdlen = struct.unpack(">HHIH", data[off:off + 10])
        off += 10
        rdata = data[off:off + rdlen]
        off += rdlen
        if rtype == 12:  # PTR: 指向服务实例名
            instance, _ = _read_name(data, off - rdlen)
            svc_match = re.search(r"_([a-z0-9-]+)\._(tcp|udp)\.", instance, re.I)
            svc = svc_match.group(0).rstrip(".") if svc_match else ""
            key = (ip, instance)
            if key not in seen:
                seen.add(key)
                services.append({"ip": ip, "instance": instance, "service": svc,
                                 "port": None, "target": "", "text": ""})
        elif rtype == 33:  # SRV
            port = struct.unpack(">H", rdata[4:6])[0]
            target, _ = _read_name(data, off - rdlen + 6)
            for srec in services:
                if srec["ip"] == ip and srec["port"] is None:
                    srec["port"] = port
                    srec["target"] = target
                    break
        elif rtype == 16:  # TXT
            try:
                txt = "".join(
                    rdata[i + 1:i + 1 + rdata[i]].decode("utf-8", errors="replace")
                    for i in range(len(rdata)) if rdata[i] and i + 1 + rdata[i] <= len(rdata)
                )
                for srec in services:
                    if srec["ip"] == ip and not srec["text"]:
                        srec["text"] = txt[:300]
                        break
            except Exception:
                pass


# ---------- RTSP OPTIONS 确认 ----------

def rtsp_probe(ip, port=554, timeout=2.0):
    """发送一条 RTSP OPTIONS（性质同端口探测的一次主动探测），返回 dict 或 None。"""
    req = f"OPTIONS rtsp://{ip}:{port}/ RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: hcs-svc-discover/1.4\r\n\r\n"
    try:
        with socket.create_connection((ip, port), timeout=timeout) as s:
            s.settimeout(timeout)
            s.sendall(req.encode())
            buf = b""
            while b"\r\n\r\n" not in buf and len(buf) < 4096:
                chunk = s.recv(1024)
                if not chunk:
                    break
                buf += chunk
        text = buf.decode("utf-8", errors="replace")
        if not text.upper().startswith("RTSP/"):
            return None
        server = ""
        public = ""
        for line in text.splitlines():
            low = line.lower()
            if low.startswith("server:"):
                server = line.partition(":")[2].strip()
            elif low.startswith("public:"):
                public = line.partition(":")[2].strip()
        hints = [h for h in RTSP_SERVER_HINTS if h in server.lower()]
        return {"ip": ip, "port": port, "server": server, "public": public,
                "vendor_hint": hints, "rtsp_confirmed": True}
    except Exception:
        return None


# ---------- 主流程 ----------

def main():
    ap = argparse.ArgumentParser(description="SSDP/mDNS 服务发现 + RTSP 确认（反偷拍阶段①c）")
    ap.add_argument("--ips", default="", help="额外做 RTSP 确认的 IP（逗号分隔，可填 wifi_scan.py 发现的设备）")
    ap.add_argument("--no-desc", action="store_true", help="不抓取 SSDP 设备描述 XML")
    ap.add_argument("--no-rtsp", action="store_true", help="跳过 RTSP OPTIONS 确认")
    ap.add_argument("--ssdp-time", type=float, default=6, help="SSDP 收听秒数（默认 6）")
    ap.add_argument("--mdns-time", type=float, default=5, help="mDNS 收听秒数（默认 5）")
    ap.add_argument("--mdns-types", default=",".join(DEFAULT_MDNS_TYPES),
                    help="逗号分隔的 mDNS 服务类型（默认内置摄像头/视频相关列表）")
    ap.add_argument("--out", default="", help="JSON 结果同时写入此文件")
    args = ap.parse_args()

    print("▶ 合规提醒：SSDP/mDNS 为标准发现流程；RTSP OPTIONS 为一次主动探测，"
          "确认你对该网络有扫描授权。不登录设备、不访问视频流。", file=e)

    # ① SSDP
    log("▶ [1/3] SSDP 组播发现 (239.255.255.250:1900)...")
    ssdp = ssdp_discover(args.ssdp_time)
    log(f"  收到 {len(ssdp)} 条设备宣告")
    for d in ssdp:
        if args.no_desc or not d.get("location"):
            d["desc"] = {}
        else:
            d["desc"] = fetch_desc(d["location"])
        suspect, weak, hits = classify_device(
            d.get("st"), d.get("server"), d.get("location"),
            d["desc"].get("friendly_name"), d["desc"].get("device_type"),
            d["desc"].get("manufacturer"))
        d["camera_suspect"] = suspect
        d["weak_match"] = weak
        d["keyword_hits"] = hits

    # ② mDNS
    types = [t.strip() for t in args.mdns_types.split(",") if t.strip()]
    log(f"▶ [2/3] mDNS 查询 {len(types)} 类服务 (224.0.0.251:5353)...")
    mdns = mdns_query(types, args.mdns_time)
    for m in mdns:
        svc = (m.get("service") or "").lower()
        m["camera_related"] = any(k in svc for k in ("rtsp", "axis-video", "networkvideo", "onvif"))

    # ③ RTSP 确认
    extra_ips = [x.strip() for x in args.ips.split(",") if x.strip()]
    cand = []
    for d in ssdp:
        if d["ip"] not in cand:
            cand.append(d["ip"])
    for m in mdns:
        if m["ip"] not in cand:
            cand.append(m["ip"])
    for ip in extra_ips:
        if ip not in cand:
            cand.append(ip)
    rtsp = []
    if not args.no_rtsp and cand:
        log(f"▶ [3/3] RTSP OPTIONS 确认（{len(cand)} 个候选 IP × 554/8554）...")
        for ip in cand:
            for port in (554, 8554):
                r = rtsp_probe(ip, port)
                if r:
                    rtsp.append(r)

    result = {
        "scan_type": "services",
        "tool": "ssdp+mdns+rtsp",
        "finished_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "ssdp_count": len(ssdp),
        "ssdp_camera_suspect_count": sum(1 for d in ssdp if d["camera_suspect"] and not d["weak_match"]),
        "mdns_count": len(mdns),
        "mdns_camera_related_count": sum(1 for m in mdns if m["camera_related"]),
        "rtsp_confirmed_count": len(rtsp),
        "ssdp_devices": ssdp,
        "mdns_services": mdns,
        "rtsp_confirmations": rtsp,
    }
    out = json.dumps(result, ensure_ascii=False, indent=2)
    print(out)
    if args.out:
        with open(args.out, "w") as f:
            f.write(out)
        log(f"▶ JSON 已写入: {args.out}")

    # 摘要
    log("\n=== 服务发现摘要（阶段①c） ===")
    log(f"SSDP 宣告 {len(ssdp)} 条（摄像头特征命中 {result['ssdp_camera_suspect_count']}）；"
        f"mDNS 服务 {len(mdns)} 条（摄像头相关 {result['mdns_camera_related_count']}）；"
        f"RTSP 确认 {len(rtsp)} 个")
    hits = [d for d in ssdp if d["camera_suspect"]]
    if not hits and not mdns and not rtsp:
        log("未发现自报家门的服务设备（组播可能被网络拦截；无响应 ≠ 无设备，请与阶段①b 端口扫描互相印证）")
    for d in hits:
        name = d["desc"].get("friendly_name") if d.get("desc") else ""
        tag = "⚠️（宽泛匹配，需复核）" if d["weak_match"] else ""
        log(f"  SSDP {d['ip']}  {name or d['st'][:40]}  命中[{','.join(d['keyword_hits'][:4])}] {tag}")
    for m in mdns:
        if m["camera_related"]:
            log(f"  mDNS {m['ip']}  {m['instance'][:60]}  端口 {m.get('port') or '?'}")
    for r in rtsp:
        hint = f" 厂商特征[{','.join(r['vendor_hint'])}]" if r["vendor_hint"] else ""
        log(f"  ✅ RTSP 已确认 {r['ip']}:{r['port']}  Server[{r['server'] or '未知'}]{hint}")
    log("提示：发现摄像头特征服务 ≠ 有人在偷拍（可能是酒店/房东合法设备），需结合场景与人工排查确认。")


if __name__ == "__main__":
    main()
