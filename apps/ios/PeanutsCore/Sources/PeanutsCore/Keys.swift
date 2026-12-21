import Foundation

/// A ledger key with what its wraps bind, docs/sync.md §8.3.
struct SpaceKey: Sendable, Equatable {
    var id: String
    var bytes: Data
    var created: Double
    /// Fingerprints of removed members, who never get this key or a later one.
    var excludes: [String]
}

/// The ledger key `k_<id>.to_<fingerprint>` holds, wrapped for that member; nil unless it opens.
func unwrapKey(space: String, id: String, created: Double, excludes: [String], wrap: JSON, me: Identity, from: Data) -> Data? {
    guard let sender = wrap["from"]?.string, let box = Box(wrap), let secret = Crypto.agree(me.privateKey, from) else { return nil }
    let ad = "peanuts/wrap|\(space)|\(id)|\(jsNumber(created))|\(excludes.joined(separator: ","))|\(sender)|\(me.fingerprint)"
    let bytes = Crypto.openBox(Crypto.derive(secret, ad), ad, box)
    return bytes?.count == 32 ? bytes : nil
}

/// The record in a person's own space approving a member of a ledger (§8.4).
func approvalRecord(space: String, fingerprint: String) -> String {
    ID.derived("w", "approve|\(space)|\(fingerprint)")
}

/// The keys an identity holds, as `LedgerKeys` in packages/sync/src/keys.ts: the personal key, for the personal space only,
/// and in other spaces the keys of their `k_` records wrapped for it by itself or by a verified member its person approved
/// for that space, with the `created` and `excludes` the wrap binds. A key becomes current only if it's from itself or from
/// such a member who isn't removed. Used from one isolation domain at a time.
final class LedgerKeys: KeyRing, @unchecked Sendable {
    let me: Identity
    private let own: Key
    private let replica: Replica
    private(set) var personalSpace: String?
    /// By space, then key ID, with who wrapped it.
    private var held: [String: [String: (key: SpaceKey, from: String)]] = [:]
    /// By space; nil inside for none.
    private var currentBySpace: [String: Key?] = [:]
    /// Key IDs whose wraps didn't open, by space, until key, member, verification or approval records change.
    private var failed: [String: Set<String>] = [:]

    init(me: Identity, replica: Replica) {
        self.me = me
        own = me.personalKey
        self.replica = replica
    }

    /// The person's own space, once a sync listed it. Returns whether it changed.
    @discardableResult
    func setPersonal(_ space: String?) -> Bool {
        guard space != personalSpace else { return false }
        personalSpace = space
        currentBySpace.removeAll()
        failed.removeAll()
        return true
    }

    /// Takes note of cells that changed in the replica.
    func changed(_ keys: [CellKey], dropped: [String]) {
        for s in dropped {
            currentBySpace[s] = nil
            held[s] = nil
            failed[s] = nil
        }
        for k in keys {
            if k.record.hasPrefix("v_") || k.record.hasPrefix("w_") {
                currentBySpace.removeAll()
                failed.removeAll()
            } else if k.record.hasPrefix("k_") || k.record.hasPrefix("u_") {
                currentBySpace[k.space] = nil
                failed[k.space] = nil
            }
        }
    }

    func get(_ id: String, space: String) -> Data? {
        if space == personalSpace { return id == own.id ? own.bytes : nil }
        return key(space, id)?.key.bytes
    }

    /// Every ledger key held for a space.
    func keysOf(_ space: String) -> [SpaceKey] {
        if space == personalSpace { return [] }
        var ids = Set(held[space].map { Array($0.keys) } ?? [])
        for record in replica.recordIds(space, prefix: "k") { ids.insert(String(record.dropFirst(2))) }
        return ids.compactMap { key(space, $0)?.key }
    }

    func current(_ space: String) -> Key? {
        if space == personalSpace { return own }
        if let cached = currentBySpace[space] { return cached }
        var best: SpaceKey?
        for k in keysOf(space) {
            guard let from = key(space, k.id)?.from, mayLead(space, from) else { continue }
            if best == nil || later(k, best!) { best = k }
        }
        let value = best.map { Key(id: $0.id, bytes: $0.bytes) }
        currentBySpace[space] = .some(value)
        return value
    }

    /// Whether this identity's person approved a member of a space, by a `w_` record (§8.4).
    func approved(_ space: String, _ fingerprint: String) -> Bool {
        if fingerprint == me.fingerprint { return true }
        guard let personal = personalSpace else { return false }
        // Readable only if written with the personal key
        return replica.value(personal, approvalRecord(space: space, fingerprint: fingerprint), "created") != nil
    }

    /// A verified person's public key, from their `v_` record in the personal space (§8.4).
    func verifiedKey(_ fingerprint: String) -> Data? {
        guard let personal = personalSpace, let key = decodeKey(replica.value(personal, "v_\(fingerprint)", "publicKey")),
              Identity.fingerprint(of: key) == fingerprint else { return nil }
        return key
    }

    /// Whether a member was removed: their `u_` record says so, or a key held excludes them.
    func removed(_ space: String, _ fingerprint: String) -> Bool {
        if case .number? = replica.value(space, "u_\(fingerprint)", "removed") { return true }
        return keysOf(space).contains { $0.excludes.contains(fingerprint) }
    }

    /// Whether `a` comes after `b` in (created, key ID).
    private func later(_ a: SpaceKey, _ b: SpaceKey) -> Bool {
        a.created != b.created ? a.created > b.created : a.id > b.id
    }

    private func mayLead(_ space: String, _ from: String) -> Bool {
        from == me.fingerprint || !removed(space, from)
    }

    private func key(_ space: String, _ id: String) -> (key: SpaceKey, from: String)? {
        if let h = held[space]?[id] { return h }
        if failed[space]?.contains(id) == true { return nil }
        if let h = unwrap(space, id) { return h }
        failed[space, default: []].insert(id)
        return nil
    }

    private func unwrap(_ space: String, _ id: String) -> (key: SpaceKey, from: String)? {
        let record = "k_\(id)"
        guard space != personalSpace, ID.isId("k", record), let wrap = replica.value(space, record, "to_\(me.fingerprint)"),
              wrap["from"]?.string != nil, wrap["nonce"]?.string != nil, wrap["box"]?.string != nil,
              case .number(let created)? = replica.value(space, record, "created"), created.isFinite else { return nil }
        var excludes: [String] = []
        if let e = replica.value(space, record, "excludes") {
            guard case .array(let items) = e else { return nil }
            excludes = items.compactMap(\.string)
            guard excludes.count == items.count else { return nil }
        }
        let sender = wrap["from"]!.string!
        let from: Data? = sender == me.fingerprint ? me.publicKey : approved(space, sender) ? verifiedKey(sender) : nil
        guard let from, let bytes = unwrapKey(space: space, id: id, created: created, excludes: excludes, wrap: wrap, me: me,
                                              from: from) else { return nil }
        let h = (key: SpaceKey(id: id, bytes: bytes, created: created, excludes: excludes), from: sender)
        held[space, default: [:]][id] = h
        return h
    }
}

/// Holds no keys, before the device has the person's identity.
final class NoKeys: KeyRing, Sendable {
    func current(_ space: String) -> Key? { nil }
    func get(_ id: String, space: String) -> Data? { nil }
}
