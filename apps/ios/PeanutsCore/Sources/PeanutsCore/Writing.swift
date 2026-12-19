import Foundation

extension ID {
    /// A new record ID, as `newId` in packages/sync/src/cell.ts.
    static func new(_ prefix: String) -> String { "\(prefix)_\(randomHex(bytes: 16))" }
}

// MARK: Defaults

extension LedgerModel {
    public struct Payee: Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
    }

    /// Live payees by name.
    public var allPayees: [Payee] {
        payees.map { Payee(id: $0.key, name: $0.value) }.sorted {
            let order = $0.name.localizedStandardCompare($1.name)
            return order == .orderedAscending || (order == .orderedSame && $0.id < $1.id)
        }
    }

    public func payee(_ id: String) -> Payee? { payees[id].map { Payee(id: id, name: $0) } }

    /// Payees by how often they were used in the 90 days to today, then by when they were last used.
    public func frequentPayees(limit: Int) -> [Payee] {
        let since = PlainDate.string(PlainDate.day(today) - 90)
        var count: [String: Int] = [:]
        var last: [String: String] = [:]
        for t in transactions {
            guard let p = t.payee, let date = t.date, date <= today else { continue }
            if date > since { count[p, default: 0] += 1 }
            if date > last[p] ?? "" { last[p] = date }
        }
        return last.keys
            .sorted { a, b in (count[a] ?? 0, last[a]!, b) > (count[b] ?? 0, last[b]!, a) }
            .prefix(limit).map { Payee(id: $0, name: payees[$0]!) }
    }

    /// The envelope of the payee's latest transaction in a budget account, as `getLastBudgetForPayee` on the web.
    public func lastEnvelope(payee: String) -> String? {
        var best: (key: (String, Int, String), envelope: String)?
        for t in transactions where t.payee == payee && accountById[t.account]?.type == .budget {
            guard let date = t.date, let envelope = t.postings.first?.envelope else { continue }
            let key = (date, t.created, t.id)
            if best == nil || key > best!.key { best = (key, envelope) }
        }
        return best?.envelope
    }

    /// The account of the payee's latest transaction, unless it's archived.
    public func lastAccount(payee: String) -> String? {
        var best: (key: (String, Int, String), account: String)?
        for t in transactions where t.payee == payee {
            guard let date = t.date else { continue }
            let key = (date, t.created, t.id)
            if best == nil || key > best!.key { best = (key, t.account) }
        }
        return best.flatMap { accountById[$0.account]?.archived == false ? $0.account : nil }
    }
}

// MARK: Entries

extension LedgerModel {
    /// A transaction, or a transfer when the payee is an account. Amounts in cents, negative for money out.
    public struct NewEntry: Sendable, Hashable {
        public enum Payee: Sendable, Hashable {
            case none
            case existing(String)
            /// Becomes the payee of that name if there is one.
            case new(String)
            /// A transfer to or from this account.
            case account(String)
        }

        public var account: String
        /// Nil only for an entry that has no date.
        public var date: String?
        public var payee: Payee
        /// Ignored in a tracking account, and in a transfer between accounts of one type.
        public var envelope: String?
        public var amount: Int
        public var note: String
        public var cleared: Bool

        public init(account: String, date: String?, payee: Payee = .none, envelope: String? = nil, amount: Int,
                    note: String = "", cleared: Bool = false) {
            self.account = account
            self.date = date
            self.payee = payee
            self.envelope = envelope
            self.amount = amount
            self.note = note
            self.cleared = cleared
        }
    }

    /// A shown entry's values, to edit: a transfer as seen from `account` if that's one of its sides, else from its budget
    /// side. A split transaction's amount is its total, with no envelope or note.
    public func entry(_ record: String, account: String? = nil) -> NewEntry? {
        if let t = transaction(record) {
            let posting = t.postings.count == 1 ? t.postings[0] : nil
            return NewEntry(account: t.account, date: t.date, payee: t.payee.map { .existing($0) } ?? .none,
                            envelope: posting?.envelope, amount: t.amount, note: posting?.note ?? "", cleared: t.cleared)
        }
        guard let x = transfer(record) else { return nil }
        let side = account.flatMap { $0 == x.from || $0 == x.to ? $0 : nil }
            ?? (accountById[x.from]?.type == .tracking ? x.to : x.from)
        let out = side == x.from
        return NewEntry(account: side, date: x.date, payee: .account(out ? x.to : x.from), envelope: x.envelope,
                        amount: out ? -x.amount : x.amount, note: x.note, cleared: out ? x.fromCleared : x.toCleared)
    }

    /// Whether a transaction has other than one posting: a split, or none. Editing keeps its postings.
    public func isSplit(_ record: String) -> Bool {
        transaction(record).map { $0.postings.count != 1 } ?? false
    }

    /// The cells that add `entry`, as `Ledger.add` writes them: fields that aren't their default, and `created`.
    func writes(_ entry: NewEntry, now: Int, newId: (String) -> String = ID.new) -> (record: String, writes: [Write]) {
        var writes: [Write] = []
        func record(_ id: String, _ fields: [(String, JSON?)]) {
            for case let (field, value?) in fields + [("created", .int(now))] {
                writes.append(Write(key: CellKey(space: space, record: id, field: field), value: value))
            }
        }
        let note = entry.note.trimmingCharacters(in: .whitespacesAndNewlines)
        let accountType = accountById[entry.account]?.type ?? .budget

        if case .account(let other) = entry.payee {
            let id = newId("x")
            let out = entry.amount < 0
            let crosses = accountType != (accountById[other]?.type ?? .budget)
            record(id, [
                ("date", entry.date.map(JSON.string)),
                ("from", .string(out ? entry.account : other)),
                ("to", .string(out ? other : entry.account)),
                ("amount", entry.amount == 0 ? nil : .int(abs(entry.amount))),
                ("note", note.isEmpty ? nil : .string(note)),
                ("envelope", crosses ? entry.envelope.map(JSON.string) : nil),
                (out ? "fromStatus" : "toStatus", entry.cleared ? .string("cleared") : nil),
            ])
            return (id, writes)
        }

        let (payee, payeeWrites) = payee(entry.payee, now: now, newId: newId)
        writes += payeeWrites
        let id = newId("t")
        let envelope = accountType == .tracking ? nil : entry.envelope
        record(id, [
            ("account", .string(entry.account)),
            ("date", entry.date.map(JSON.string)),
            ("payee", payee.map(JSON.string)),
            ("postings", .array([Self.json(Posting(envelope: envelope, amount: entry.amount, note: note))])),
            ("status", entry.cleared ? .string("cleared") : nil),
        ])
        return (id, writes)
    }

    /// The cells that change a shown entry to `entry`, as `Ledger.save` writes them: the fields whose values change, with
    /// their values before, to undo. A split transaction keeps its postings; an envelope that doesn't count, in a tracking
    /// account or on a transfer between accounts of one type, is kept. Nil if the entry isn't shown, or `entry` would
    /// turn a transaction into a transfer or back.
    func writes(editing record: String, to entry: NewEntry, now: Int,
                newId: (String) -> String = ID.new) -> (writes: [Write], undo: [Write])? {
        let status = { (cleared: Bool) in JSON.string(cleared ? "cleared" : "open") }
        let note = { (new: String, old: String) in new == old ? old : new.trimmingCharacters(in: .whitespacesAndNewlines) }
        var extra: [Write] = []
        let before: [(String, JSON)]
        let after: [(String, JSON)]
        if let t = transaction(record) {
            if case .account = entry.payee { return nil }
            before = [
                ("account", .string(t.account)), ("date", t.date.map(JSON.string) ?? .null), ("payee", t.payee.map(JSON.string) ?? .null),
                ("postings", .array(t.postings.map(Self.json))), ("status", status(t.cleared)),
            ]
            let resolved = payee(entry.payee, now: now, newId: newId)
            let payee = resolved.id
            extra = resolved.writes
            var postings = t.postings
            if let old = postings.first, postings.count == 1 {
                let envelope = accountById[entry.account]?.type == .tracking ? old.envelope : entry.envelope
                postings = [Posting(envelope: envelope, amount: entry.amount, note: note(entry.note, old.note))]
            }
            after = [
                ("account", .string(entry.account)), ("date", entry.date.map(JSON.string) ?? .null),
                ("payee", payee.map(JSON.string) ?? .null), ("postings", .array(postings.map(Self.json))),
                ("status", status(entry.cleared)),
            ]
        } else if let x = transfer(record) {
            guard case .account(let other) = entry.payee, other != entry.account else { return nil }
            before = [
                ("date", x.date.map(JSON.string) ?? .null), ("from", .string(x.from)), ("to", .string(x.to)), ("amount", .int(x.amount)),
                ("note", .string(x.note)), ("envelope", x.envelope.map(JSON.string) ?? .null),
                ("fromStatus", status(x.fromCleared)), ("toStatus", status(x.toCleared)),
            ]
            let out = entry.amount < 0 || (entry.amount == 0 && entry.account == x.from)
            let crosses = accountById[entry.account]?.type != accountById[other]?.type
            let otherCleared = other == x.from ? x.fromCleared : other == x.to && x.toCleared
            after = [
                ("date", entry.date.map(JSON.string) ?? .null), ("from", .string(out ? entry.account : other)),
                ("to", .string(out ? other : entry.account)), ("amount", .int(abs(entry.amount))),
                ("note", .string(note(entry.note, x.note))), ("envelope", (crosses ? entry.envelope : x.envelope).map(JSON.string) ?? .null),
                ("fromStatus", status(out ? entry.cleared : otherCleared)), ("toStatus", status(out ? otherCleared : entry.cleared)),
            ]
        } else {
            return nil
        }
        let old = Dictionary(uniqueKeysWithValues: before)
        var writes = extra
        var undo: [Write] = []
        for (field, value) in after where old[field]!.text != value.text {
            let key = CellKey(space: space, record: record, field: field)
            writes.append(Write(key: key, value: value))
            undo.append(Write(key: key, value: old[field]!))
        }
        return undo.isEmpty ? ([], []) : (writes, undo)
    }

    /// The cells that delete a record, and those that restore it, as `Ledger.remove` and `restore` write them.
    func writes(deleting record: String) -> (writes: [Write], undo: [Write]) {
        let key = CellKey(space: space, record: record, field: "deleted")
        return ([Write(key: key, value: .bool(true))], [Write(key: key, value: .bool(false))])
    }

    /// The cells of a move of `amount` from one envelope to another for a month, as `Ledger.moveAssigned` writes them; a
    /// negative amount goes the other way. None when it would move nothing.
    func writes(move amount: Int, from: String, to: String, month: Int, note: String, by: String?, now: Int,
                newId: (String) -> String = ID.new) -> (record: String, writes: [Write])? {
        guard from != to, amount != 0 else { return nil }
        let id = newId("m")
        let note = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let fields: [(String, JSON?)] = [
            ("from", .string(amount > 0 ? from : to)),
            ("to", .string(amount > 0 ? to : from)),
            ("amount", .int(abs(amount))),
            ("month", .string(PlainDate.monthString(month))),
            ("note", note.isEmpty ? nil : .string(note)),
            ("by", by.map(JSON.string)),
            ("created", .int(now)),
        ]
        return (id, fields.compactMap { f, v in v.map { Write(key: CellKey(space: space, record: id, field: f), value: $0) } })
    }

    /// The payee an entry gets: a new one is added, unless one has its name, as `addPayee` on the web does.
    private func payee(_ payee: NewEntry.Payee, now: Int, newId: (String) -> String) -> (id: String?, writes: [Write]) {
        switch payee {
        case .existing(let id): return (id, [])
        case .new(let name):
            let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
            if let same = payees.first(where: { Self.sameName($0.value, name) }) { return (same.key, []) }
            let id = newId("p")
            let fields: [(String, JSON)] = (name.isEmpty ? [] : [("name", .string(name))]) + [("created", .int(now))]
            return (id, fields.map { Write(key: CellKey(space: space, record: id, field: $0.0), value: $0.1) })
        case .none, .account: return (nil, [])
        }
    }

    /// A posting as a `postings` cell holds it.
    private static func json(_ p: Posting) -> JSON {
        .object([("envelope", p.envelope.map(JSON.string) ?? .null), ("amount", .int(p.amount)), ("note", .string(p.note))])
    }

    /// As `sameName` in apps/web/src/lib/rank.ts.
    static func sameName(_ a: String, _ b: String) -> Bool {
        a.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == b.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
}

// MARK: Envelopes

extension LedgerModel {
    /// The cells of a new envelope, last in its group (nil: No group), as `Ledger.addBudget` writes them.
    func writes(newEnvelope name: String, group: String?, now: Int,
                newId: (String) -> String = ID.new) -> (record: String, writes: [Write]) {
        let id = newId("b")
        let siblings = envelopes.filter { $0.id != Self.inflow && $0.group == group }.map { ($0.id, $0.order) }
        return (id, appending(id, to: siblings, [("name", name), ("group", group)], now: now))
    }

    /// The cells of a new group, last, as `Ledger.addBudgetCategory` writes them.
    func writes(newGroup name: String, now: Int, newId: (String) -> String = ID.new) -> (record: String, writes: [Write]) {
        let id = newId("g")
        return (id, appending(id, to: groups.map { ($0.id, $0.order) }, [("name", name)], now: now))
    }

    /// The cells that favorite an envelope or stop, and those that undo it; nil if it isn't live.
    func writes(favorite: Bool, envelope id: String) -> (writes: [Write], undo: [Write])? {
        guard let e = envelope(id) else { return nil }
        guard e.favorite != favorite else { return ([], []) }
        let key = CellKey(space: space, record: id, field: "favorite")
        return ([Write(key: key, value: .bool(favorite))], [Write(key: key, value: .bool(e.favorite))])
    }

    /// A new record's cells, ordered last among `siblings`, with new order keys for the fewest siblings that make room.
    /// A trimmed name; fields left out are empty.
    private func appending(_ id: String, to siblings: [(id: String, order: String?)], _ fields: [(String, String?)],
                           now: Int) -> [Write] {
        let (order, moved) = OrderKey.at(siblings.map { (item: $0.id, key: $0.order) }, siblings.count)
        var writes = moved.map { Write(key: CellKey(space: space, record: $0.item, field: "order"), value: .string($0.key)) }
        let values = fields.map { ($0, $1?.trimmingCharacters(in: .whitespacesAndNewlines)) } + [("order", order)]
        for case let (field, value?) in values where !value.isEmpty {
            writes.append(Write(key: CellKey(space: space, record: id, field: field), value: .string(value)))
        }
        writes.append(Write(key: CellKey(space: space, record: id, field: "created"), value: .int(now)))
        return writes
    }
}

// MARK: Writing

extension Peanuts {
    /// What a change wrote, to undo.
    public struct Change: Sendable {
        /// The record added, moved, changed or deleted.
        public let record: String
        let undo: [Write]
    }

    /// Whether this device can change a ledger: enrolled, with write access, and knowing the ledger's schema.
    public func canWrite(_ space: String) -> Bool {
        guard setup == .ready, spaces.contains(where: { $0.id == space && $0.access == "write" }),
              let model = model(space) else { return false }
        return model.schema <= LedgerModel.schema
    }

    /// Adds a transaction or transfer. Undoing deletes it, and keeps a payee it added.
    @discardableResult
    public func add(_ entry: LedgerModel.NewEntry, in space: String) throws -> Change {
        let model = try ledger(space)
        let (record, writes) = model.writes(entry, now: Int(client.now()))
        try write(writes)
        return Change(record: record, undo: model.writes(deleting: record).writes)
    }

    /// Moves money between envelopes for a month; nil when that moves nothing.
    @discardableResult
    public func move(_ amount: Int, from: String, to: String, month: Int, note: String = "", in space: String) throws -> Change? {
        let model = try ledger(space)
        guard let (record, writes) = model.writes(move: amount, from: from, to: to, month: month, note: note,
                                                  by: fingerprint, now: Int(client.now())) else { return nil }
        try write(writes)
        return Change(record: record, undo: model.writes(deleting: record).writes)
    }

    /// Changes a transaction or transfer; nil when nothing changes. Undoing puts back the fields it changed.
    @discardableResult
    public func edit(_ record: String, to entry: LedgerModel.NewEntry, in space: String) throws -> Change? {
        let model = try ledger(space)
        guard let (writes, undo) = model.writes(editing: record, to: entry, now: Int(client.now())) else {
            throw StorageError(description: "\(record) can’t be changed like that")
        }
        guard !writes.isEmpty else { return nil }
        try write(writes)
        return Change(record: record, undo: undo)
    }

    /// Adds an envelope, last in its group (nil: No group). Undoing deletes it.
    @discardableResult
    public func addEnvelope(named name: String, group: String?, in space: String) throws -> Change {
        let model = try ledger(space)
        let (record, writes) = model.writes(newEnvelope: name, group: group, now: Int(client.now()))
        try write(writes)
        return Change(record: record, undo: model.writes(deleting: record).writes)
    }

    /// Adds a group, last. Undoing deletes it.
    @discardableResult
    public func addGroup(named name: String, in space: String) throws -> Change {
        let model = try ledger(space)
        let (record, writes) = model.writes(newGroup: name, now: Int(client.now()))
        try write(writes)
        return Change(record: record, undo: model.writes(deleting: record).writes)
    }

    /// Favorites an envelope or stops; nil when that changes nothing. Undoing puts it back.
    @discardableResult
    public func setFavorite(_ favorite: Bool, envelope: String, in space: String) throws -> Change? {
        guard let (writes, undo) = try ledger(space).writes(favorite: favorite, envelope: envelope) else {
            throw StorageError(description: "no envelope \(envelope)")
        }
        guard !writes.isEmpty else { return nil }
        try write(writes)
        return Change(record: envelope, undo: undo)
    }

    /// Deletes a record. Undoing restores it.
    @discardableResult
    public func delete(_ record: String, in space: String) throws -> Change {
        let (writes, undo) = try ledger(space).writes(deleting: record)
        try write(writes)
        return Change(record: record, undo: undo)
    }

    public func undo(_ change: Change) throws {
        try write(change.undo)
    }

    private func ledger(_ space: String) throws -> LedgerModel {
        guard let model = model(space) else { throw StorageError(description: "no ledger \(space)") }
        return model
    }

    private func write(_ writes: [Write]) throws {
        try client.act(writes)
        refresh()
        requestSync()
    }
}
