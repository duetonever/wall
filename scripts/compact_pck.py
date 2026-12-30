"""Compact a standalone Godot 4.7 Windows export without changing resource paths.

Only unencrypted v4 packs are supported. Directory offsets are relative to
file_base. Preserve the original path bytes (including padding), sizes and
digests. The engine reads data by offset, so equal files can share storage.
"""
from __future__ import annotations

import argparse
import hashlib
import math
import os
import struct
import sys
import tempfile
from pathlib import Path

MAGIC = 0x43504447          # "GDPC"
FMT = 4                     # Godot 4.7 PCK 格式版本
HDR_FIXED = 40              # 6*u32 + 2*u64
FILE_BASE_POS = 24
DIR_OFFSET_POS = 32
FLAG_DIR_ENCRYPTED = 1
FLAG_REL_FILEBASE = 2
CHUNK = 1 << 20


def reject(msg: str) -> None:
    print(f"REJECT: {msg}", file=sys.stderr)
    raise SystemExit(2)


def _read_exact(f, n: int) -> bytes:
    b = f.read(n)
    if len(b) != n:
        reject("unexpected end of file")
    return b


def _md5_at(f, off: int, size: int) -> bytes:
    f.seek(off)
    h = hashlib.md5()
    left = size
    while left:
        b = f.read(min(CHUNK, left))
        if not b:
            reject("unexpected end of file")
        h.update(b)
        left -= len(b)
    return h.digest()


def _bytes_equal(f1, o1: int, f2, o2: int, size: int) -> bool:
    left = size
    while left:
        n = min(CHUNK, left)
        f1.seek(o1)
        a = f1.read(n)
        f2.seek(o2)
        b = f2.read(n)
        if a != b:
            return False
        o1 += n
        o2 += n
        left -= n
    return True


def parse_pack(f, fsz: int):
    """严格解析并校验 PCK。返回 (meta, flags, base, entries, dir_offset)。

    entries 元素: (sl, raw_path, logical_path, ofs, size, md5, eflags)。
    raw_path 含对齐填充，原样保留以保证逻辑路径逐字节不变。
    """
    if fsz < HDR_FIXED + 4:
        reject("file too small to be a PCK")
    f.seek(0)
    head = _read_exact(f, HDR_FIXED)
    magic, ver, vmaj, vmin, vpat, flags = struct.unpack_from("<6I", head, 0)
    if magic != MAGIC:
        f.seek(fsz - 4)
        tail = f.read(4)
        if len(tail) == 4 and struct.unpack("<I", tail)[0] == MAGIC:
            reject("embedded/self-contained PCK (magic at EOF); standalone required")
        reject("not a PCK file (bad magic)")
    if ver != FMT:
        reject(f"unsupported pack format version {ver} (expected {FMT})")
    if (vmaj, vmin) != (4, 7):
        reject(f"unsupported engine version {vmaj}.{vmin}")
    if flags & FLAG_DIR_ENCRYPTED:
        reject("encrypted pack directory")
    if flags & ~FLAG_REL_FILEBASE:
        reject(f"unsupported pack flags 0x{flags:x}")
    base, doff = struct.unpack_from("<QQ", head, FILE_BASE_POS)
    if not HDR_FIXED <= base <= 4096 or not base <= doff <= fsz - 4:
        reject("invalid file_base/dir_offset")
    f.seek(HDR_FIXED)
    reserved = _read_exact(f, base - HDR_FIXED)
    if any(reserved):
        reject("non-zero reserved header region (unknown layout)")
    f.seek(doff)
    (count,) = struct.unpack("<I", _read_exact(f, 4))
    if count == 0:
        reject("empty pack")
    entries = []
    seen = set()
    for _ in range(count):
        (sl,) = struct.unpack("<I", _read_exact(f, 4))
        if sl == 0 or sl > 4096 or sl % 4:
            reject(f"invalid path length {sl}")
        raw = _read_exact(f, sl)
        nul = raw.find(b"\x00")
        path_bytes = raw if nul < 0 else raw[:nul]
        pad = raw[len(path_bytes):]
        if not path_bytes or any(pad):
            reject("malformed path padding")
        try:
            logical = path_bytes.decode("utf-8")
        except UnicodeDecodeError:
            reject("non-UTF-8 resource path")
        ofs, size = struct.unpack("<QQ", _read_exact(f, 16))
        md5 = _read_exact(f, 16)
        (ef,) = struct.unpack("<I", _read_exact(f, 4))
        if ef & 1:
            reject(f"encrypted entry: {logical}")
        if ef & 2:
            reject(f"patch removal entry unsupported: {logical}")
        if ef:
            reject(f"unsupported entry flags 0x{ef:x}: {logical}")
        if logical in seen:
            reject(f"duplicate logical path: {logical}")
        seen.add(logical)
        entries.append((sl, raw, logical, ofs, size, md5, ef))
    if f.tell() != fsz:
        reject("trailing bytes after directory (unknown layout)")
    by_ofs = {}
    for sl, raw, logical, ofs, size, md5, ef in entries:
        a = base + ofs
        if a < base or a + size > doff:
            reject(f"data range out of bounds: {logical}")
        prev = by_ofs.get(ofs)
        if prev is not None and prev != (size, md5):
            reject(f"conflicting entries share offset {ofs}")
        by_ofs[ofs] = (size, md5)
    spans = sorted((base + o, s) for o, (s, _) in by_ofs.items() if s)
    for (a1, s1), (a2, _) in zip(spans, spans[1:]):
        if a1 + s1 > a2:
            reject("overlapping data ranges")
    for ofs, (size, md5) in by_ofs.items():
        if _md5_at(f, base + ofs, size) != md5:
            reject(f"stored MD5 does not match data at offset {ofs}")
    return (vmaj, vmin, vpat), flags, base, entries, doff


def plan_dedup(f, base: int, entries):
    """按 (size, md5) 分组并逐字节确认。返回 (reps, old->new 偏移映射, align, 节省字节)。"""
    align = base
    for e in entries:
        align = math.gcd(align, base + e[3])
    align = align or 1
    groups = {}
    for e in entries:
        groups.setdefault((e[4], e[5]), []).append(e)
    reps = []
    for (size, md5), members in groups.items():
        ofs_set = sorted({m[3] for m in members})
        rep = ofs_set[0]
        for other in ofs_set[1:]:
            if not _bytes_equal(f, base + rep, f, base + other, size):
                reject(f"same MD5 but different bytes (size={size}, md5={md5.hex()})")
        reps.append((rep, size, md5))
    reps.sort(key=lambda r: r[0])
    new_ofs = {}
    pos = base
    saved = 0
    for rep, size, md5 in reps:
        rel = pos - base
        for m in groups[(size, md5)]:
            new_ofs[m[3]] = rel
        pos += size
        pos += (-pos) % align
        saved += size * (len({m[3] for m in groups[(size, md5)]}) - 1)
    return reps, new_ofs, align, saved


def write_pack(src, tmp, meta, flags: int, base: int, entries, reps, new_ofs, align: int) -> None:
    vmaj, vmin, vpat = meta
    with open(src, "rb") as fi, open(tmp, "wb") as fo:
        fo.write(struct.pack("<6I", MAGIC, FMT, vmaj, vmin, vpat, flags))
        fo.write(struct.pack("<Q", base))
        fo.write(struct.pack("<Q", 0))            # dir_offset 占位，稍后回填
        fo.write(b"\x00" * (base - HDR_FIXED))    # 保留区
        for rep, size, md5 in reps:
            fi.seek(base + rep)
            left = size
            while left:
                b = fi.read(min(CHUNK, left))
                if not b:
                    reject("unexpected end of input")
                fo.write(b)
                left -= len(b)
            fo.write(b"\x00" * ((-fo.tell()) % align))
        new_doff = fo.tell()
        fo.write(struct.pack("<I", len(entries)))
        for sl, raw, logical, ofs, size, md5, ef in entries:
            fo.write(struct.pack("<I", sl))
            fo.write(raw)
            fo.write(struct.pack("<QQ", new_ofs[ofs], size))
            fo.write(md5)
            fo.write(struct.pack("<I", ef))
        fo.seek(DIR_OFFSET_POS)
        fo.write(struct.pack("<Q", new_doff))
        fo.flush()
        os.fsync(fo.fileno())


def verify(src, tmp) -> int:
    """二次校验：重新解析输出，逐路径做字节级比对。"""
    with open(src, "rb") as fi:
        fsz = os.fstat(fi.fileno()).st_size
        meta_i, flags_i, base_i, ent_i, _ = parse_pack(fi, fsz)
        with open(tmp, "rb") as fo:
            osz = os.fstat(fo.fileno()).st_size
            meta_o, flags_o, base_o, ent_o, _ = parse_pack(fo, osz)
            if (meta_i, flags_i, base_i) != (meta_o, flags_o, base_o):
                reject("verification failed: header mismatch")
            if len(ent_i) != len(ent_o):
                reject("verification failed: entry count mismatch")
            for ei, eo in zip(ent_i, ent_o):
                if (ei[0], ei[1], ei[4], ei[5], ei[6]) != (eo[0], eo[1], eo[4], eo[5], eo[6]):
                    reject(f"verification failed: directory mismatch for {ei[2]}")
                if not _bytes_equal(fi, base_i + ei[3], fo, base_o + eo[3], ei[4]):
                    reject(f"verification failed: byte mismatch for {ei[2]}")
    return len(ent_i)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Godot 4.7 独立 PCK 存储去重（标准库实现）")
    ap.add_argument("input")
    ap.add_argument("-o", "--output", default=None)
    ap.add_argument("--check", action="store_true", help="只读检查与统计，不写文件")
    ap.add_argument("--force", action="store_true", help="允许覆盖已存在的输出文件")
    args = ap.parse_args(argv)

    src = Path(args.input).resolve()
    if not src.is_file():
        reject(f"input not found: {src}")
    with open(src, "rb") as f:
        st0 = os.fstat(f.fileno())
        meta, flags, base, entries, doff = parse_pack(f, st0.st_size)
        reps, new_ofs, align, saved = plan_dedup(f, base, entries)
    n_before = len({e[3] for e in entries})
    print(f"输入: {src}")
    print(f"Godot {meta[0]}.{meta[1]}.{meta[2]}  格式 v{FMT}  flags={flags}  条目 {len(entries)}")
    print(f"唯一存储块 {n_before} -> {len(reps)}  对齐 {align}  可消除冗余 {saved} 字节")
    if args.check:
        print("CHECK OK（只读，未写任何文件）")
        return 0

    out = Path(args.output).resolve() if args.output else src.with_name(src.stem + ".dedup.pck")
    if out == src:
        reject("output must differ from input")
    if not out.parent.is_dir():
        reject(f"output directory missing: {out.parent}")
    if out.exists() and not args.force:
        reject(f"output exists (use --force): {out}")
    with tempfile.TemporaryDirectory(dir=out.parent) as staging:
        tmp = Path(staging) / "compact.pck"
        write_pack(src, tmp, meta, flags, base, entries, reps, new_ofs, align)
        n = verify(src, tmp)
        st1 = src.stat()
        if (st0.st_size, st0.st_mtime_ns) != (st1.st_size, st1.st_mtime_ns):
            reject("input file changed during run")
        os.replace(tmp, out)
    print(f"输出: {out}  大小 {out.stat().st_size} 字节（输入 {st0.st_size}）")
    print(f"二次逐路径校验通过：{n} 条路径字节级一致")
    print("OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())