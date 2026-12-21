import CryptoKit
import Foundation
import Observation

/// The app without its UI: data, sync, pairing and enrolling. Read `version` (or any view) to observe changes.
@MainActor
@Observable
public final class Peanuts {
    public enum Phase: Hashable, Sendable {
        case idle, syncing, offline, unpaired, wrongPerson
        /// Needs attention; the error code.
        case stopped(String)
    }

    /// Whose identity the personal space holds, docs/sync.md §8.2.
    public enum Setup: Hashable, Sendable {
        /// Not synced yet.
        case unknown
        /// No device has written the person's identity: set Peanuts up on the web first.
        case missing
        /// Another device's: enroll with the recovery key or a link.
        case enroll
        /// This device has it.
        case ready
    }

    /// Spaces to which access was lost, possibly through a restore: answer whether to discard them.
    public struct DiscardQuestion: Identifiable {
        public let id = UUID()
        public let spaces: [SpaceInfo]
        public let answer: @MainActor (Bool) -> Void
    }

    /// A ledger this device holds.
    public struct Ledger: Hashable, Sendable, Identifiable {
        public var id: String
        /// Nil until a key opens it.
        public var name: String?
    }

    public private(set) var phase: Phase = .idle
    public private(set) var spaces: [SpaceInfo] = []
    /// Whose data this installation holds.
    public private(set) var owner: Person?
    /// Who it is paired as.
    public private(set) var paired: Person?
    /// Cells not yet sent.
    public private(set) var pending = 0
    /// Changes with every change of the data.
    public private(set) var version = 0
    public private(set) var discardQuestion: DiscardQuestion?
    public private(set) var serverURL: URL?
    public private(set) var isPaired = false
    /// The link that paired this device didn't enroll it: its enrollment was used, expired or isn't the person's.
    public private(set) var linkFailed = false
    /// The person's fingerprint, once enrolled.
    public private(set) var fingerprint: String?

    @ObservationIgnored let client: Client
    @ObservationIgnored private let secrets: any SecretStore
    @ObservationIgnored private let session: URLSession
    @ObservationIgnored private let deviceKey: SymmetricKey
    @ObservationIgnored private var loop: SyncLoop!
    @ObservationIgnored private var active = false
    @ObservationIgnored private var events: Task<Void, Never>?
    @ObservationIgnored private var eventsGeneration = 0
    @ObservationIgnored private var reopenTimer: Task<Void, Never>?
    @ObservationIgnored private var reopenDelay = reopenFirst
    /// The secret of the link that paired this device, until it enrolled or failed.
    @ObservationIgnored private var linkSecret: Data?
    @ObservationIgnored private var cachedLedgers: (version: Int, value: [Ledger])?
    @ObservationIgnored private var cachedModel: (space: String, version: Int, today: String, value: LedgerModel?)?

    private static let reopenFirst: Duration = .seconds(5)
    private static let reopenLast: Duration = .seconds(300)

    /// Opens the store in `directory`, or in memory if nil. Loads and decrypts off the main thread.
    public static func open(
        directory: URL?,
        secrets: any SecretStore = KeychainSecretStore(),
        session: URLSession = .shared,
        now: @escaping @Sendable () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
    ) async throws -> Peanuts {
        let path = directory.map { $0.appending(path: "peanuts.sqlite").path(percentEncoded: false) } ?? ":memory:"
        let deviceKey = Self.deviceKey(secrets)
        let (storage, replica, keys) = try await Task.detached(priority: .userInitiated) { () throws -> (Storage, Replica, any KeyRing) in
            let storage = try Storage(path: path)
            let replica = Replica()
            let keys: any KeyRing
            let personal = storage.meta.spaces.first { $0.personal && $0.access == "write" }?.id
            if let me = storage.meta.identity?.open(deviceKey) {
                let ring = LedgerKeys(me: me, replica: replica)
                ring.setPersonal(personal)
                keys = ring
                Client.fill(replica, try storage.allCells(), keys: ring, personal: personal) { ring.changed($0, dropped: []) }
            } else {
                keys = NoKeys()
                Client.fill(replica, try storage.allCells(), keys: keys, personal: personal) { _ in }
            }
            return (storage, replica, keys)
        }.value
        return try Peanuts(storage: storage, replica: replica, keys: keys, deviceKey: deviceKey, secrets: secrets, session: session,
                           now: now)
    }

    /// The device key, made on first launch (docs/sync.md §8.2). A new one if the Keychain lost it, as on a restored phone.
    private static func deviceKey(_ secrets: any SecretStore) -> SymmetricKey {
        if let text = secrets.get("deviceKey"), let data = Data(base64Encoded: text), data.count == 32 { return SymmetricKey(data: data) }
        let key = SymmetricKey(size: .bits256)
        secrets.set("deviceKey", key.withUnsafeBytes { Data($0) }.base64EncodedString())
        return key
    }

    init(storage: Storage, replica: Replica, keys: any KeyRing, deviceKey: SymmetricKey, secrets: any SecretStore,
         session: URLSession, now: @escaping @Sendable () -> Int64) throws {
        self.secrets = secrets
        self.session = session
        self.deviceKey = deviceKey
        client = Client(storage: storage, replica: replica, keys: keys,
                        transport: { _ in throw URLError(.notConnectedToInternet) }, now: now)
        // A node not matching this device's means the installation was copied or restored here.
        if secrets.get("node") != storage.meta.node {
            try storage.transaction { tx in
                var m = tx.meta
                m.node = ID.newNode()
                tx.setMeta(m)
            }
            secrets.set("node", storage.meta.node)
        }
        client.transport = { [weak self] request in
            guard let self else { throw URLError(.cancelled) }
            return try await self.post(request)
        }
        client.registerSpace = { [weak self] space in
            guard let self else { throw URLError(.cancelled) }
            return try await self.register(space)
        }
        client.confirmDiscard = { [weak self] spaces in await self?.ask(spaces) ?? false }
        client.mayRun = { [weak self] in
            if let m = self?.client.meta, let owner = m.owner, let paired = m.paired, owner.id != paired.id { throw WrongPerson() }
        }
        client.afterSync = { [weak self] in self?.settle() ?? false }
        replica.onChange = { [weak self] in self?.version += 1 }
        loop = SyncLoop(
            sync: { [weak self] in
                guard let self else { return SyncResult(ok: true) }
                guard self.serverURL != nil, self.isPaired else { return SyncResult(ok: false, error: "unauthorized") }
                let result = await self.client.sync()
                self.refresh()
                return result
            },
            onState: { [weak self] phase in
                guard let self else { return }
                self.phase = phase
                if phase != .syncing { self.connect() }
            })
        serverURL = storage.meta.server.flatMap(URL.init(string:))
        refresh()
    }

    // MARK: Reading

    /// The person's own space, once a sync listed it.
    public var personalSpace: String? {
        spaces.first { $0.personal && $0.access == "write" }?.id
    }

    public var setup: Setup {
        _ = version
        guard let personal = personalSpace else { return .unknown }
        guard let publicKey = Enrollment.identityPublicKey(client.replica, personal) else { return .missing }
        return (client.keys as? LedgerKeys)?.me.encodedPublicKey == publicKey ? .ready : .enroll
    }

    /// A ledger's records and figures as of today, rebuilt as syncs arrive; nil while it can't be read.
    public func model(_ space: String) -> LedgerModel? {
        let v = version
        let today = PlainDate.today()
        if let c = cachedModel, c.space == space, c.version == v, c.today == today { return c.value }
        let value = LedgerModel(client.replica, space: space, today: today)
        cachedModel = (space, v, today, value)
        return value
    }

    /// The ledgers this device holds, by name; those it can't read yet last.
    public var ledgers: [Ledger] {
        let v = version
        if let c = cachedLedgers, c.version == v { return c.value }
        let replica = client.replica
        let personal = personalSpace
        let writable = Set(spaces.filter { $0.access == "write" }.map(\.id))
        var value: [Ledger] = []
        for space in writable.union(replica.spaceIds) where space != personal {
            if case .number? = replica.value(space, "ledger", "created") {
                if case .bool(true)? = replica.value(space, "ledger", "deleted") { continue }
                value.append(Ledger(id: space, name: replica.value(space, "ledger", "name")?.string ?? ""))
            } else if writable.contains(space) {
                value.append(Ledger(id: space, name: nil))
            }
        }
        value.sort { a, b in
            switch (a.name, b.name) {
            case let (x?, y?): x.localizedStandardCompare(y) == .orderedAscending || (x == y && a.id < b.id)
            case (_?, nil): true
            case (nil, _?): false
            case (nil, nil): a.id < b.id
            }
        }
        cachedLedgers = (v, value)
        return value
    }

    // MARK: Lifecycle

    /// Call with true when the app comes to the foreground and false when it leaves.
    public func setActive(_ active: Bool) {
        self.active = active
        if !active {
            disconnect()
            return
        }
        Task { await loop.fresh() }
    }

    /// Stops syncing, waits for the sync under way and closes the store. Before opening the same directory again: SQLite
    /// fails an open that overlaps the last connection closing.
    public func close() async {
        active = false
        disconnect()
        loop.stop()
        // A sync waiting for an answer would never end
        discardQuestion?.answer(false)
        await loop.idle()
        client.storage.close()
    }

    /// Syncs now, or once more after the sync under way. Returns when idle.
    public func sync() async {
        await loop.request()
    }

    /// Asks for a sync without waiting.
    public func requestSync() {
        Task { await loop.request() }
    }

    /// Takes what is shown of storage.
    func refresh() {
        let meta = client.meta
        if spaces != meta.spaces { spaces = meta.spaces }
        if owner != meta.owner { owner = meta.owner }
        if paired != meta.paired { paired = meta.paired }
        let count = (try? client.storage.outboxCount()) ?? 0
        if pending != count { pending = count }
        let isPaired = secrets.get("token") != nil
        if self.isPaired != isPaired { self.isPaired = isPaired }
        let fingerprint = (client.keys as? LedgerKeys)?.me.fingerprint
        if self.fingerprint != fingerprint { self.fingerprint = fingerprint }
        notePersonal()
    }

    /// Gives the key ring the personal space, once a sync listed it.
    private func notePersonal() {
        if let ring = client.keys as? LedgerKeys, ring.setPersonal(personalSpace) { client.rekey() }
    }

    private func ask(_ spaces: [SpaceInfo]) async -> Bool {
        await withCheckedContinuation { continuation in
            discardQuestion = DiscardQuestion(spaces: spaces) { [weak self] discard in
                self?.discardQuestion = nil
                continuation.resume(returning: discard)
            }
        }
    }

    // MARK: Enrolling

    /// After each sync, holding it: enrolls with the link that paired this device, and nulls its enrollment (§8.5).
    /// Returns whether it wrote.
    private func settle() -> Bool {
        refresh()
        guard let secret = linkSecret, let personal = personalSpace else { return false }
        linkSecret = nil
        guard let opened = Enrollment.open(client.replica, space: personal, secret: secret) else {
            linkFailed = true
            return false
        }
        do {
            if setup != .ready { try take(opened.identity) }
            try client.act([Write(key: CellKey(space: personal, record: opened.record, field: "identity"), value: .null)])
            return true
        } catch {
            linkFailed = true
            return false
        }
    }

    /// Enrolls with a typed recovery key (§8.5); false if it isn't the person's.
    public func enroll(recoveryKey input: String) throws -> Bool {
        guard let code = Enrollment.normalizeRecoveryKey(input), let personal = personalSpace,
              let identity = Enrollment.recover(client.replica, space: personal, code: code) else { return false }
        try take(identity)
        refresh()
        return true
    }

    /// Keeps the person's identity under the device key, and reads with its keys from now on.
    private func take(_ identity: Identity) throws {
        let sealed = SealedIdentity(identity, deviceKey: deviceKey)
        try client.storage.transaction { tx in
            var m = tx.meta
            m.identity = sealed
            tx.setMeta(m)
        }
        let ring = LedgerKeys(me: identity, replica: client.replica)
        ring.setPersonal(personalSpace)
        client.keys = ring
        client.rekey()
        linkFailed = false
        fingerprint = identity.fingerprint
    }

    // MARK: Server and pairing

    /// Sets the server's base URL, such as `https://peanuts.example.com`.
    public func setServer(_ url: URL?) throws {
        try client.storage.transaction { tx in
            var m = tx.meta
            m.server = url?.absoluteString
            tx.setMeta(m)
        }
        serverURL = url
        disconnect()
        requestSync()
    }

    public enum PairError: Error, Equatable {
        case noServer
        case network
        /// The code is wrong, used or expired.
        case badCode
        case slowDown
        case other(String)
    }

    /// Pairs and enrolls with a link from the web app's "Add a device…" (§8.5).
    public func pair(link: Enrollment.Link, device: String) async throws(PairError) {
        if link.server != serverURL {
            do {
                try setServer(link.server)
            } catch {
                throw .other("\(error)")
            }
        }
        linkFailed = false
        linkSecret = nil
        try await pair(code: link.code, device: device)
        // Each sync from here uses the new token; the next one enrolls, or a later one if it fails.
        linkSecret = link.secret
        await loop.request()
    }

    /// Pairs this installation as the person whose code it is. Keeps local data and node. If the person differs from the
    /// data's owner, `phase` becomes `.wrongPerson` until `discardLocalData()`.
    public func pair(code: String, device: String) async throws(PairError) {
        guard let server = serverURL else { throw .noServer }
        await loop.idle()
        var request = URLRequest(url: server.appending(path: "pair"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: [
            "code": code.trimmingCharacters(in: .whitespacesAndNewlines), "device": device, "client": "native",
        ])
        struct Answer: Decodable {
            var error: String?
            var person: Person?
            var token: String?
        }
        let status: Int
        let answer: Answer?
        do {
            let (data, response) = try await session.data(for: request)
            status = (response as? HTTPURLResponse)?.statusCode ?? 0
            answer = try? JSONDecoder().decode(Answer.self, from: data)
        } catch {
            throw .network
        }
        guard status == 200, let person = answer?.person, let token = answer?.token else {
            if status >= 500 || status == 0 { throw .network }
            switch answer?.error {
            case "bad_code": throw .badCode
            case "slow_down": throw .slowDown
            case let e?: throw .other(e)
            case nil: throw .network
            }
        }
        secrets.set("token", token)
        do {
            try client.storage.transaction { tx in
                var m = tx.meta
                m.owner = m.owner ?? person
                m.paired = person
                tx.setMeta(m)
            }
        } catch {
            throw .other("\(error)")
        }
        refresh()
        await loop.fresh()
    }

    /// Discards all local data and the identity, and gives the installation to the person it is paired as.
    public func discardLocalData() throws {
        let old = client.meta
        var fresh = Meta.empty()
        fresh.server = old.server
        fresh.owner = old.paired
        fresh.paired = old.paired
        try client.storage.reset(fresh)
        secrets.set("node", fresh.node)
        client.keys = NoKeys()
        client.replica.removeAll()
        refresh()
        requestSync()
    }

    private func post(_ request: SyncRequest) async throws -> (status: Int, body: SyncAnswer) {
        guard let server = serverURL, let token = secrets.get("token") else { return (401, .failure("unauthorized")) }
        var r = URLRequest(url: server.appending(path: "sync"))
        r.httpMethod = "POST"
        r.cachePolicy = .reloadIgnoringLocalCacheData
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let encoder = JSONEncoder()
        encoder.outputFormatting = .withoutEscapingSlashes
        r.httpBody = try encoder.encode(request)
        let (data, response) = try await session.data(for: r)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let body = await Task.detached { try? JSONDecoder().decode(SyncAnswer.self, from: data) }.value
        // Proxies answer without JSON.
        return (status, body ?? .failure(status == 401 ? "unauthorized" : "network"))
    }

    private func register(_ space: String) async throws -> (status: Int, error: String?) {
        guard let server = serverURL, let token = secrets.get("token") else { return (401, "unauthorized") }
        var r = URLRequest(url: server.appending(path: "spaces"))
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        r.httpBody = try JSONSerialization.data(withJSONObject: ["id": space])
        let (data, response) = try await session.data(for: r)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        return (status, (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String)
    }

    // MARK: Events

    /// Opens or closes the event stream, as fits the state.
    private func connect() {
        let wanted = active && isPaired && serverURL != nil && (phase == .idle || phase == .syncing)
        if !wanted {
            if phase != .offline { disconnect() }
            return
        }
        if events != nil || reopenTimer != nil { return }
        eventsGeneration += 1
        let generation = eventsGeneration
        events = Task { [weak self] in await self?.stream(generation) }
    }

    private func stream(_ generation: Int) async {
        guard let server = serverURL, let token = secrets.get("token") else { return }
        var request = URLRequest(url: server.appending(path: "events"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 60
        var ended = false
        do {
            let (bytes, response) = try await session.bytes(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            reopenDelay = Self.reopenFirst
            requestSync()
            var event = ""
            for try await line in bytes.lines {
                if generation != eventsGeneration { return }
                if line.hasPrefix("event:") {
                    event = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
                } else if line.hasPrefix("data:") {
                    if event == "end" {
                        ended = true
                        break
                    }
                    event = ""
                    await received(String(line.dropFirst(5)))
                }
            }
        } catch {}
        guard generation == eventsGeneration, !Task.isCancelled else { return }
        disconnect()
        if !ended {
            // A sync shows why, such as a revoked token. Reopening waits longer each time.
            let delay = reopenDelay
            reopenDelay = min(reopenDelay * 2, Self.reopenLast)
            reopenTimer = Task { [weak self] in
                try? await Task.sleep(for: delay)
                guard !Task.isCancelled, let self else { return }
                self.reopenTimer = nil
                self.connect()
            }
        }
        requestSync()
    }

    private func received(_ data: String) async {
        guard let j = JSON.parse(data), let space = j["space"]?.string, let seq = j["seq"]?.safeInteger else { return }
        // The sync under way may already bring it.
        await loop.idle()
        if seq > client.meta.cursors[space] ?? 0 { requestSync() }
    }

    private func disconnect() {
        reopenTimer?.cancel()
        reopenTimer = nil
        eventsGeneration += 1
        events?.cancel()
        events = nil
    }
}

/// Runs syncs one at a time, again if asked for meanwhile, and retries with growing delays.
@MainActor
final class SyncLoop {
    private let sync: () async -> SyncResult
    private let onState: (Peanuts.Phase) -> Void
    private var running: Task<Void, Never>?
    private var again = false
    private var delay: Duration = firstRetry
    private var timer: Task<Void, Never>?
    private var stopped = false

    private static let firstRetry: Duration = .seconds(1)
    private static let lastRetry: Duration = .seconds(300)

    init(sync: @escaping () async -> SyncResult, onState: @escaping (Peanuts.Phase) -> Void) {
        self.sync = sync
        self.onState = onState
    }

    /// Syncs now, or once more after the sync under way. Returns when idle.
    func request() async {
        guard !stopped else { return }
        stopTimer()
        again = true
        if running == nil {
            running = Task {
                await run()
                running = nil
            }
        }
        await running?.value
    }

    /// As `request`, starting over with short delays: the network or the user is back.
    func fresh() async {
        delay = Self.firstRetry
        await request()
    }

    /// Runs no more syncs; the one under way finishes.
    func stop() {
        stopped = true
        again = false
        stopTimer()
    }

    /// Returns once no sync runs.
    func idle() async {
        while let r = running { await r.value }
    }

    private func run() async {
        while again && !stopped {
            again = false
            onState(.syncing)
            let phase = await attempt()
            onState(phase)
            if phase != .idle {
                // Asked for during the attempt, e.g. by pairing: the cause may be gone.
                if again { continue }
                if phase == .offline { retryLater() }
                return
            }
            delay = Self.firstRetry
        }
    }

    private func attempt() async -> Peanuts.Phase {
        let result = await sync()
        if result.ok { return .idle }
        if result.retry { return .offline }
        switch result.error {
        case "unauthorized": return .unpaired
        case "wrong_person": return .wrongPerson
        default: return .stopped(result.error ?? "unknown")
        }
    }

    private func retryLater() {
        guard !stopped else { return }
        let d = delay
        timer = Task { [weak self] in
            try? await Task.sleep(for: d)
            guard !Task.isCancelled else { return }
            await self?.request()
        }
        delay = min(delay * 2, Self.lastRetry)
    }

    private func stopTimer() {
        timer?.cancel()
        timer = nil
    }
}
