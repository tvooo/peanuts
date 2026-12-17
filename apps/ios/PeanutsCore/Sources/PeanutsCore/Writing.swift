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

// MARK: New records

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
        public var date: String
        public var payee: Payee
        /// Ignored in a tracking account, and in a transfer between accounts of one type.
        public var envelope: String?
        public var amount: Int
        public var note: String
        public var cleared: Bool

        public init(account: String, date: String, payee: Payee = .none, envelope: String? = nil, amount: Int,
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
                ("date", .string(entry.date)),
                ("from", .string(out ? entry.account : other)),
                ("to", .string(out ? other : entry.account)),
                ("amount", entry.amount == 0 ? nil : .int(abs(entry.amount))),
                ("note", note.isEmpty ? nil : .string(note)),
                ("envelope", crosses ? entry.envelope.map(JSON.string) : nil),
                (out ? "fromStatus" : "toStatus", entry.cleared ? .string("cleared") : nil),
            ])
            return (id, writes)
        }

        var payee: String?
        switch entry.payee {
        case .existing(let id): payee = id
        case .new(let name):
            let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
            if let same = payees.first(where: { Self.sameName($0.value, name) }) {
                payee = same.key
            } else {
                payee = newId("p")
                record(payee!, [("name", name.isEmpty ? nil : .string(name))])
            }
        case .none, .account: break
        }
        let id = newId("t")
        let envelope = accountType == .tracking ? nil : entry.envelope
        let posting = JSON.object([("envelope", envelope.map(JSON.string) ?? .null), ("amount", .int(entry.amount)), ("note", .string(note))])
        record(id, [
            ("account", .string(entry.account)),
            ("date", .string(entry.date)),
            ("payee", payee.map(JSON.string)),
            ("postings", .array([posting])),
            ("status", entry.cleared ? .string("cleared") : nil),
        ])
        return (id, writes)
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

    /// As `sameName` in apps/web/src/lib/rank.ts.
    static func sameName(_ a: String, _ b: String) -> Bool {
        a.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == b.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
}

// MARK: Writing

extension Peanuts {
    /// Whether this device can change a ledger: enrolled, with write access, and knowing the ledger's schema.
    public func canWrite(_ space: String) -> Bool {
        guard setup == .ready, spaces.contains(where: { $0.id == space && $0.access == "write" }),
              let model = model(space) else { return false }
        return model.schema <= LedgerModel.schema
    }

    /// Adds a transaction or transfer; returns its record, for `remove`.
    @discardableResult
    public func add(_ entry: LedgerModel.NewEntry, in space: String) throws -> String {
        guard let model = model(space) else { throw StorageError(description: "no ledger \(space)") }
        let (record, writes) = model.writes(entry, now: Int(client.now()))
        try write(writes)
        return record
    }

    /// Moves money between envelopes for a month; returns the move's record, for `remove`.
    @discardableResult
    public func move(_ amount: Int, from: String, to: String, month: Int, note: String = "", in space: String) throws -> String? {
        guard let model = model(space) else { throw StorageError(description: "no ledger \(space)") }
        guard let (record, writes) = model.writes(move: amount, from: from, to: to, month: month, note: note,
                                                  by: fingerprint, now: Int(client.now())) else { return nil }
        try write(writes)
        return record
    }

    /// Deletes a record, such as to undo `add` or `move`.
    public func remove(_ record: String, in space: String) throws {
        try write([Write(key: CellKey(space: space, record: record, field: "deleted"), value: .bool(true))])
    }

    private func write(_ writes: [Write]) throws {
        try client.act(writes)
        refresh()
        requestSync()
    }
}
