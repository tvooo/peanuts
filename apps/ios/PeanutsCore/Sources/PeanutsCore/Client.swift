import Foundation

struct SyncRequest: Encodable, Sendable {
    var protocolVersion = 1
    var database: String?
    var push: [Cell]
    var cursors: [String: Int64]

    enum CodingKeys: String, CodingKey { case protocolVersion = "protocol", database, push, cursors }

    func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(protocolVersion, forKey: .protocolVersion)
        try c.encode(database, forKey: .database)
        try c.encode(push, forKey: .push)
        try c.encode(cursors, forKey: .cursors)
    }
}

/// A response body: a page, or an error.
struct SyncAnswer: Decodable, Sendable {
    var error: String?
    var serverTime: Int64?
    var database: String?
    var spaces: [SpaceInfo]?
    var cells: [Cell]?
    var cursors: [String: Int64]?
    var more: Bool?

    static func failure(_ code: String) -> SyncAnswer { SyncAnswer(error: code) }
}

/// Sends one request; throws on network failure.
typealias Transport = @MainActor (SyncRequest) async throws -> (status: Int, body: SyncAnswer)

/// Registers a space with `POST /spaces`: the status and error code; throws on network failure.
typealias RegisterSpace = @MainActor (String) async throws -> (status: Int, error: String?)

public struct SyncResult: Sendable, Equatable {
    public var ok: Bool
    /// Error code, or `network`.
    public var error: String?
    /// Worth retrying later without user action.
    public var retry = false
}

struct WrongPerson: Error {}

/// What an action writes to a cell; the clock is added.
struct Write: Sendable {
    var key: CellKey
    var value: JSON
}

private let pushCells = 500
private let pushBytes = 3 * 1024 * 1024

/// Storage, replica and sync, as `Client` in packages/sync/src/client.ts. Storage holds wire values; the replica also holds
/// their plaintext.
@MainActor
final class Client {
    let replica: Replica
    let storage: Storage
    var keys: any KeyRing
    var transport: Transport
    var registerSpace: RegisterSpace?
    let now: @Sendable () -> Int64
    /// Whether to delete spaces to which access was lost, if a restore may be the cause.
    var confirmDiscard: (([SpaceInfo]) async -> Bool)?
    /// Checked before each sync.
    var mayRun: () throws -> Void = {}
    /// Runs after each sync that reached the server; returns whether it wrote.
    var afterSync: (() async -> Bool)?
    private var syncing: Task<SyncResult, Never>?
    private var pushLimit = pushCells

    init(storage: Storage, replica: Replica, keys: any KeyRing, transport: @escaping Transport, now: @escaping @Sendable () -> Int64) {
        self.storage = storage
        self.replica = replica
        self.keys = keys
        self.transport = transport
        self.now = now
    }

    var meta: Meta { storage.meta }

    /// A stored cell's parsed plaintext; nil if it doesn't decrypt or parse.
    nonisolated static func read(_ c: Cell, keys: some KeyRing) -> JSON? {
        let text = CellCrypto.isPlainRecord(c.record) ? c.value : CellCrypto.open(c, keys: keys)
        return text.flatMap(JSON.parse)
    }

    /// Puts cells into the replica: key records first, then those of the personal space, so that the cells they unlock decrypt.
    nonisolated static func fill(_ replica: Replica, _ cells: [Cell], keys: some KeyRing, personal: String?,
                                 changed: ([CellKey]) -> Void) {
        let plain = cells.filter { CellCrypto.isPlainRecord($0.record) }
        let own = cells.filter { !CellCrypto.isPlainRecord($0.record) && $0.space == personal }
        let rest = cells.filter { !CellCrypto.isPlainRecord($0.record) && $0.space != personal }
        replica.batch {
            for group in [plain, own, rest] {
                for c in group { replica.put(c, read(c, keys: keys)) }
                changed(group.map(\.key))
            }
        }
    }

    /// Writes cells as one user action, with one tick.
    @discardableResult
    func act(_ writes: [Write]) throws -> [Cell] {
        guard Set(writes.map(\.key)).count == writes.count else { throw StorageError(description: "an action writes each cell once") }
        let written = try storage.transaction { tx -> [Cell] in
            var meta = tx.meta
            meta.last = meta.last.tick(wall: now() + meta.offset)
            let hlc = meta.last.hlc(node: meta.node)
            var cells: [Cell] = []
            for w in writes {
                let text = w.value.text
                var value = text
                if !CellCrypto.isPlainRecord(w.key.record) {
                    guard let key = keys.current(w.key.space) else { throw StorageError(description: "no key for \(w.key.space)") }
                    value = try CellCrypto.seal(w.key, hlc: hlc, text: text, with: key)
                }
                guard value.utf8.count <= maxValueBytes else {
                    throw StorageError(description: "\(w.key.field) is longer than \(maxValueBytes) bytes")
                }
                cells.append(Cell(space: w.key.space, record: w.key.record, field: w.key.field, value: value, hlc: hlc))
            }
            tx.setMeta(meta)
            return try write(tx, cells)
        }
        show(written, dropped: [])
        return written
    }

    /// Reads cells again that didn't decrypt, such as after a key arrived.
    func rekey() {
        let again = replica.unreadable.compactMap { replica.cell($0) }
        guard !again.isEmpty else { return }
        let ring = keys as? LedgerKeys
        Self.fill(replica, again, keys: keys, personal: ring?.personalSpace) { ring?.changed($0, dropped: []) }
    }

    /// Merges cells into storage and the outbox; returns those that won.
    private func write(_ tx: Tx, _ cells: [Cell]) throws -> [Cell] {
        var written: [Cell] = []
        for c in cells {
            guard c.wins(over: try tx.get(c.key)) else { continue }
            try tx.put(c)
            try tx.enqueue(OutboxEntry(key: c.key, hlc: c.hlc))
            written.append(c)
        }
        return written
    }

    /// Shows what a transaction changed in storage.
    private func show(_ cells: [Cell], dropped: [String]) {
        let ring = keys as? LedgerKeys
        replica.batch {
            for s in dropped { replica.dropSpace(s) }
            ring?.changed([], dropped: dropped)
            Self.fill(replica, cells, keys: keys, personal: ring?.personalSpace) { ring?.changed($0, dropped: []) }
        }
        // Cells read before the records that unlock them
        if cells.contains(where: { unlocks($0.record) }) { rekey() }
    }

    // MARK: Sync

    /// Pushes and pulls until done, then runs `afterSync`, and pushes again if that wrote anything.
    func sync() async -> SyncResult {
        if let syncing { return await syncing.value }
        let task = Task { await self.syncAll() }
        syncing = task
        let result = await task.value
        syncing = nil
        return result
    }

    private func syncAll() async -> SyncResult {
        do {
            try mayRun()
        } catch {
            return SyncResult(ok: false, error: error is WrongPerson ? "wrong_person" : "\(error)")
        }
        let result = await exchange()
        guard result.ok, await afterSync?() == true else { return result }
        return await exchange()
    }

    private func exchange() async -> SyncResult {
        var attempt = 0
        while attempt < 5 {
            let step: StepResult
            do {
                step = try await self.step()
            } catch {
                return SyncResult(ok: false, error: "\(error)")
            }
            switch step {
            case .done: return SyncResult(ok: true)
            case .again: continue
            case .failed(let answer):
                let code = answer.error ?? "network"
                if code == "clock_ahead" {
                    guard (try? await restamp()) == true else { return SyncResult(ok: false, error: "network", retry: true) }
                    attempt += 1
                    continue
                }
                if code == "database_changed", let database = answer.database {
                    try? adopt(database)
                    attempt += 1
                    continue
                }
                if code == "too_large" && pushLimit > 1 {
                    pushLimit = (pushLimit + 1) / 2
                    continue
                }
                return SyncResult(ok: false, error: code, retry: code == "network" || code == "slow_down")
            }
        }
        return SyncResult(ok: false, error: "network", retry: true)
    }

    private enum StepResult {
        case done, again
        case failed(SyncAnswer)
    }

    /// One push and pull, after registering spaces.
    private func step() async throws -> StepResult {
        if let failed = await registerSpaces() { return .failed(failed) }
        let meta = storage.meta
        let held = heldSpaces(meta)
        let push = try storage.transaction { tx in try tx.queuedCells(skip: held, limit: pushLimit, bytes: pushBytes) }
        let request = SyncRequest(database: meta.database, push: push, cursors: meta.cursors)
        let answer = await send(request)
        if answer.error != nil { return .failed(answer) }
        let pending = try await receive(request, answer)
        return answer.more == true || pending ? .again : .done
    }

    /// Registers the spaces listed to register (docs/sync.md §5); a space that's taken stays local.
    private func registerSpaces() async -> SyncAnswer? {
        guard let registerSpace else { return nil }
        let meta = storage.meta
        let listed = Set(writable(meta))
        let local = meta.database == nil ? replica.spaceIds : []
        for space in Set(meta.register + local).sorted() {
            if listed.contains(space) {
                try? registered(space, granted: false)
                continue
            }
            let answer: (status: Int, error: String?)
            do {
                answer = try await registerSpace(space)
            } catch {
                return .failure("network")
            }
            if answer.status == 200 || answer.error == "space_taken" {
                try? registered(space, granted: answer.status == 200)
                continue
            }
            guard answer.status < 500, let error = answer.error else { return .failure("network") }
            return .failure(error)
        }
        return nil
    }

    /// Takes a space off the list to register; if `granted`, lets its cells be pushed.
    private func registered(_ space: String, granted: Bool) throws {
        try storage.transaction { tx in
            var m = tx.meta
            m.register.removeAll { $0 == space }
            if granted { m.spaces = m.spaces.filter { $0.id != space } + [SpaceInfo(id: space, access: "write")] }
            tx.setMeta(m)
        }
    }

    /// Sends a request and takes the clock offset from its answer.
    private func send(_ request: SyncRequest) async -> SyncAnswer {
        let status: Int
        let body: SyncAnswer
        do {
            (status, body) = try await transport(request)
        } catch {
            return .failure("network")
        }
        if let serverTime = body.serverTime {
            let offset = HLC.offset(device: now(), server: serverTime)
            if offset != storage.meta.offset {
                try? storage.transaction { tx in
                    var m = tx.meta
                    m.offset = offset
                    tx.setMeta(m)
                }
            }
        }
        if status == 200 {
            guard body.database != nil, body.cells != nil, body.spaces != nil else { return .failure("network") }
            return body
        }
        if status >= 500 { return .failure("network") }
        if body.error == nil { return .failure(status == 401 ? "unauthorized" : "network") }
        return body
    }

    /// Applies a page. Returns whether cells remain to be pushed or spaces to be registered.
    private func receive(_ request: SyncRequest, _ page: SyncAnswer) async throws -> Bool {
        let spaces = page.spaces ?? []
        let lost = spaces.filter { $0.access == "none" }
        let before = storage.meta
        var discard = true
        let local = replica.spaceIds
        let asked = lost.filter { !before.kept.contains($0.id) && local.contains($0.id) }
        if before.afterRestore && !asked.isEmpty { discard = await confirmDiscard?(asked) ?? false }
        let askedIds = Set(asked.map(\.id))

        var changed: [Cell] = []
        var dropped: [String] = []
        let pending = try storage.transaction { tx -> Bool in
            var meta = tx.meta
            var cursors = meta.cursors.merging(page.cursors ?? [:]) { $1 }
            var last = meta.last
            for cell in page.cells ?? [] {
                last = last.observe(cell.hlc)
                guard cell.wins(over: try tx.get(cell.key)) else { continue }
                try tx.put(cell)
                try tx.dequeue(cell.key)
                changed.append(cell)
            }
            let accepted = Set(spaces.filter { $0.access == "write" }.map(\.id))
            let outbox = Dictionary(try tx.outbox().map { ($0.key, $0.hlc) }, uniquingKeysWith: { $1 })
            for c in request.push where accepted.contains(c.space) && outbox[c.key] == c.hlc {
                try tx.dequeue(c.key)
            }
            meta.last = last

            let listed = Set(spaces.map(\.id))
            let register = meta.afterRestore ? Array(Set(meta.register + local.filter { !listed.contains($0) })).sorted() : meta.register
            var kept = Set(meta.kept.filter { !accepted.contains($0) })
            for s in lost {
                if kept.contains(s.id) { continue }
                if meta.afterRestore && askedIds.contains(s.id) && !discard {
                    kept.insert(s.id)
                    continue
                }
                try tx.dropSpace(s.id)
                cursors[s.id] = nil
                dropped.append(s.id)
            }
            meta.database = page.database
            meta.cursors = cursors
            meta.spaces = spaces
            meta.kept = Array(kept).sorted()
            meta.afterRestore = meta.afterRestore && page.more == true
            meta.register = register
            tx.setMeta(meta)
            // Even if it lists no spaces, a response says what's writable
            let held = heldSpaces(meta, known: true)
            let unsent = try tx.outbox().contains { !held($0.key.space) }
            return unsent || (registerSpace != nil && !register.isEmpty)
        }
        show(changed.filter { !dropped.contains($0.space) }, dropped: dropped)
        return pending
    }

    /// Re-stamps and re-encrypts cells that are ahead of the server's clock (docs/sync.md §5).
    private func restamp() async throws -> Bool {
        var greatest = Clock.zero
        var cursors: [String: Int64] = [:]
        var more = true
        while more {
            let request = SyncRequest(database: storage.meta.database, push: [], cursors: cursors)
            let answer = await send(request)
            if answer.error != nil { return false }
            for c in answer.cells ?? [] { greatest = greatest.observe(c.hlc) }
            _ = try await receive(request, answer)
            cursors.merge(answer.cursors ?? [:]) { $1 }
            more = answer.more == true
        }
        let changed = try storage.transaction { tx -> [Cell] in
            var meta = tx.meta
            var queued: [Cell] = []
            for e in try tx.outbox() { if let c = try tx.get(e.key) { queued.append(c) } }
            let (last, cells) = restampCells(queued, node: meta.node, greatestPulled: greatest, serverTime: now() + meta.offset)
            let original = Dictionary(queued.map { ($0.key, $0) }, uniquingKeysWith: { $1 })
            var out: [Cell] = []
            for c in cells {
                let resealed = try reseal(original[c.key]!, hlc: c.hlc)
                try tx.put(resealed)
                try tx.reclock(c.key, c.hlc)
                out.append(resealed)
            }
            meta.last = last
            tx.setMeta(meta)
            return out
        }
        show(changed, dropped: [])
        return true
    }

    /// The same plaintext under another clock, with the key it had.
    private func reseal(_ c: Cell, hlc: String) throws -> Cell {
        if CellCrypto.isPlainRecord(c.record) { return Cell(space: c.space, record: c.record, field: c.field, value: c.value, hlc: hlc) }
        guard let id = CellCrypto.keyId(of: c.value), let bytes = keys.get(id, space: c.space),
              let text = CellCrypto.open(c, keys: keys) else {
            throw StorageError(description: "can't re-encrypt \(c.space)/\(c.record)/\(c.field)")
        }
        let value = try CellCrypto.seal(c.key, hlc: hlc, text: text, with: Key(id: id, bytes: bytes))
        return Cell(space: c.space, record: c.record, field: c.field, value: value, hlc: hlc)
    }

    /// Starts over with a restored database.
    private func adopt(_ database: String) throws {
        try storage.transaction { tx in
            var meta = tx.meta
            meta.database = database
            meta.cursors = [:]
            meta.afterRestore = true
            tx.setMeta(meta)
            let queued = Set(try tx.outbox().map(\.key))
            for c in try tx.all() where !queued.contains(c.key) {
                try tx.enqueue(OutboxEntry(key: c.key, hlc: c.hlc))
            }
        }
    }
}

/// Key, member, verification and approval records: changing them may unlock cells (§8).
private func unlocks(_ record: String) -> Bool {
    record.hasPrefix("k_") || record.hasPrefix("u_") || record.hasPrefix("v_") || record.hasPrefix("w_")
}

func writable(_ meta: Meta) -> [String] {
    meta.spaces.filter { $0.access == "write" }.map(\.id)
}

/// Spaces whose cells stay in the outbox: known not to be writable.
func heldSpaces(_ meta: Meta, known: Bool? = nil) -> @Sendable (String) -> Bool {
    let write = Set(writable(meta))
    let known = known ?? !meta.spaces.isEmpty
    return { known && !write.contains($0) }
}

/// Maps the clocks of outbox cells that are too far ahead to new ticks, keeping their order.
func restampCells(_ outbox: [Cell], node: String, greatestPulled: Clock, serverTime: Int64) -> (last: Clock, cells: [Cell]) {
    let taken = outbox.map { HLC.needsRestamp($0.hlc, node: node, serverTime: serverTime) }
    var last = greatestPulled
    for (c, t) in zip(outbox, taken) where !t { last = max(last, Clock(hlc: c.hlc)) }
    var clocks: [String: String] = [:]
    for hlc in Set(zip(outbox, taken).filter(\.1).map(\.0.hlc)).sorted() {
        last = last.tick(wall: serverTime)
        clocks[hlc] = last.hlc(node: node)
    }
    let cells = zip(outbox, taken).filter(\.1).map { c, _ in
        Cell(space: c.space, record: c.record, field: c.field, value: c.value, hlc: clocks[c.hlc]!)
    }
    return (last, cells)
}
