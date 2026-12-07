# Atlas Embedded Storage Engine Plan DAG

Authoritative two-level development plan organized into strictly nested
architectural phases (`P0`–`P2`), viewed live by `make-no-mistakes`.

Current wave: Wave 2 (P1 Core Storage & Query Engine)

## Status

### Wave 2 Snapshot

- **Phase `P0` sealed (`3/3` done):** framing codecs and WAL crash recovery verified and merged.
- **`P1-01` verified:** memtable & SSTable builder passed full coverage and `1x -> 8x` scaling checks; queued to land.
- **`P1-02` under review:** `@auditor` verifying leveled compaction merge invariants.
- **`P1-03` active:** `@worker-query` implementing the multi-source range merge iterator.

> Next milestone once `P1-01`–`P1-03` seal: `P1-04` end-to-end embedded CLI & crash-recovery differential suite.

## Phases

| Phase | Title |
|---|---|
| P0 | Foundation & Framing |
| P1 | Core Embedded Engine |
| P2 | Replication & Tooling |

## Items by level

| Level | Id | Title | Size | Hard | Needs | Files |
|---|---|---|---|---|---|---|
| 0 | P0-01 | Done: Workspace layout, lint configuration, and CI checks | S | no | none | `Cargo.toml`, `.github/` |
| 1 | P0-02 | Done: Binary framing, CRC32C checksums, and varint codecs | M | no | P0-01 | `crates/atlas-codec/` |
| 1 | P0-03 | Done: Append-only write-ahead log and crash recovery replay | M | yes | P0-01 | `crates/atlas-wal/` |
| 2 | P1-01 | Verified: Lock-free memtable and sorted-string table (SST) builder | L | yes | P0-02, P0-03 | `crates/atlas-sstable/` |
| 2 | P1-02 | Verifying [auditor]: Leveled compaction scheduler and manifest store | L | yes | P0-02, P0-03 | `crates/atlas-compact/` |
| 2 | P1-03 | Active [worker-query]: Point-lookup, range-scan, and snapshot iterator API | M | no | P0-02 | `crates/atlas-query/` |
| 3 | P1-04 | End-to-end embedded engine CLI and crash-recovery differential suite | M | no | P1-01, P1-02, P1-03 | `crates/atlas-cli/` |
| 4 | P2-01 | Raft consensus replication log and leader election | L | yes | P1-04 | `crates/atlas-raft/` |
| 4 | P2-02 | Prometheus metrics exporter and live inspection CLI | S | no | P1-04 | `crates/atlas-ops/` |

## Module sub-DAGs

| Parent | Id | Title | Needs | Files |
|---|---|---|---|---|
| P0-02 | varint | Done: Unsigned and zigzag LEB128 varint encoders | none | `crates/atlas-codec/src/varint.rs` |
| P0-02 | crc | Done: Hardware-accelerated CRC32C frame checksums | none | `crates/atlas-codec/src/crc.rs` |
| P0-02 | frame | Done: Length-prefixed binary record framing | varint, crc | `crates/atlas-codec/src/frame.rs` |
| P0-03 | segment | Done: Fixed-size append-only WAL segment writer | none | `crates/atlas-wal/src/segment.rs` |
| P0-03 | index | Done: Sparse LSN-to-offset block index | segment | `crates/atlas-wal/src/index.rs` |
| P0-03 | recover | Done: Torn-write detection and deterministic replay | index | `crates/atlas-wal/src/recover.rs` |
| P1-01 | memtable | Done: Arena-backed ordered skip-list memtable | none | `crates/atlas-sstable/src/memtable.rs` |
| P1-01 | bloom | Done: Partitioned ribbon filter block builder | none | `crates/atlas-sstable/src/bloom.rs` |
| P1-01 | writer | Done: Prefix-compressed SSTable block writer | memtable, bloom | `crates/atlas-sstable/src/writer.rs` |
| P1-01 | reader | Verified: Binary-search SSTable reader and cache | writer | `crates/atlas-sstable/src/reader.rs` |
| P1-02 | manifest | Done: Versioned LSM level manifest log | none | `crates/atlas-compact/src/manifest.rs` |
| P1-02 | picker | Done: Size-tiered and leveled overlap score picker | manifest | `crates/atlas-compact/src/picker.rs` |
| P1-02 | merge | Verifying [auditor]: K-way streaming merge-compaction runner | picker | `crates/atlas-compact/src/merge.rs` |
| P1-03 | snapshot | Done: MVCC sequence-number snapshot pin registry | none | `crates/atlas-query/src/snapshot.rs` |
| P1-03 | merge-iter | Active [worker-query]: Heap-backed multi-source range iterator | snapshot | `crates/atlas-query/src/merge_iter.rs` |
| P1-03 | api | Public get, scan, and batch-write engine facade | merge-iter | `crates/atlas-query/src/lib.rs` |

## Completion log

### P0-01 — 2026-11-27T17:20Z

Repository layout, strict lint configuration, and CI verification checks sealed (`18/18` tests passing, `98.4%` line coverage, `1x -> 8x` build-check scaling `7.3x`). Resolved an intermittent relative-path mismatch between local runs and fresh checkouts.

### P0-02 — 2026-11-28T14:45Z

Binary framing, hardware-accelerated CRC32C checksums, and unsigned/zigzag LEB128 varint codecs complete (`64/64` tests passing, `97.9%` lines / `100%` functions, `1x -> 8x` scaling `7.82x` work / `8.04x` heap bytes). Caught and fixed a truncated-frame boundary bug where 10-byte varints overflowed without returning an explicit decode error.

### P0-03 — 2026-11-29T19:10Z

Append-only write-ahead log, sparse LSN block index, and torn-write crash recovery replay sealed (`92/92` tests passing, `96.8%` lines / `98.5%` functions, `1x -> 8x` replay scaling `8.11x` work / `7.95x` heap bytes). Fixed a partial-tail recovery corner case where a torn CRC header overlapped a segment boundary during sequential replay.

## Task status log

### P1-01/reader — 2026-11-30T07:10Z [Active]

Started implementing binary-search SSTable block reader and bounded LRU page cache.

### P1-01/reader — 2026-11-30T08:45Z [Verifying]

Implemented binary-search block lookup, prefix-restart decoding, and corrupt-block checksum negative controls (`41/41` tests passing, `97.4%` lines). Handed off for verification.

### P1-01/reader — 2026-11-30T09:20Z [Verified]

Passed independent audit and `1x -> 8x` lookup scaling check (`1.18x` `O(log n)` instructions, `0` unexpected heap allocations). Queued to land with Wave 2.

### P1-02/merge — 2026-11-30T08:30Z [Active]

Building K-way streaming merge-compaction runner with tombstone retention across active MVCC snapshots.

### P1-02/merge — 2026-11-30T10:15Z [Verifying]

Streaming K-way merge runner complete (`54/54` tests passing, `96.9%` lines); `@auditor` checking duplicate-key version ordering and L0 overlap edge cases.

### P1-03/snapshot — 2026-11-30T08:05Z [Done]

MVCC sequence-number snapshot pin registry merged and sealed (`29/29` tests, `99.1%` lines, `1x -> 8x` pin/unpin scaling `7.6x`).

### P1-03/merge-iter — 2026-11-30T09:40Z [Active]

`@worker-query` implementing min-heap multi-source range iterator across memtable and leveled SSTable readers with snapshot visibility filtering.
