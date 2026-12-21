import Foundation

/// A ledger's live records, links resolved, and its figures, as `Ledger` in apps/web/src/models/Ledger.ts computes them
/// (docs/sync.md §9.2, §9.5). It never generates occurrences; `Peanuts` writes the new records it lays out (Writing.swift).
public final class LedgerModel {
    public enum AccountType: String, Sendable { case budget, tracking }

    public struct Account: Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let type: AccountType
        public let archived: Bool
        let order: String?
    }

    public struct Group: Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        let order: String?
    }

    public struct Envelope: Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        /// A live group, else nil.
        public let group: String?
        public let archived: Bool
        public let favorite: Bool
        public let note: String
        let order: String?
    }

    public struct Goal: Sendable, Hashable, Identifiable {
        public enum Kind: String, Sendable {
            /// What's available in a month should reach the target.
            case available
            /// What's assigned in each month should reach the target.
            case monthlyAssignment = "monthly_assignment"
        }

        public let id: String
        public let envelope: String
        public let kind: Kind
        public let target: Int
        let created: Int
    }

    public struct GoalProgress: Sendable, Hashable {
        public let current: Int
        public let target: Int
        /// From 0 to 1.
        public let fraction: Double
        public let isComplete: Bool
    }

    /// A move as an envelope sees it.
    public struct EnvelopeMove: Sendable, Hashable, Identifiable {
        public let id: String
        /// When it was made, in milliseconds since 1970.
        public let created: Int
        /// The envelope on the other side; nil if it isn't live.
        public let other: String?
        /// What the envelope got: negative when money left it.
        public let amount: Int
        public let note: String
    }

    public struct Posting: Sendable, Hashable {
        /// A live envelope, else nil.
        public let envelope: String?
        public let amount: Int
        public let note: String
    }

    public struct Transaction: Sendable, Hashable, Identifiable {
        public let id: String
        let created: Int
        public let account: String
        public let date: String?
        /// A live payee, else nil.
        public let payee: String?
        public let postings: [Posting]
        public let cleared: Bool
        public var amount: Int { postings.reduce(0) { $0 + $1.amount } }
    }

    public struct Transfer: Sendable, Hashable, Identifiable {
        public let id: String
        let created: Int
        public let date: String?
        public let from: String
        public let to: String
        public let amount: Int
        public let note: String
        /// A live envelope, else nil.
        public let envelope: String?
        public let fromCleared: Bool
        public let toCleared: Bool
    }

    struct Move: Sendable {
        let id: String
        let created: Int
        /// Live envelopes, else nil.
        let from: String?
        let to: String?
        let amount: Int
        let month: Int
        let note: String
    }

    public struct Figures: Sendable, Hashable {
        public var assigned = 0
        public var activity = 0
        public var available = 0
        public init() {}
    }

    /// An envelope group as the budget shows it; `group` nil is "No group".
    public struct Section: Sendable, Hashable, Identifiable {
        public let group: Group?
        public let envelopes: [Envelope]
        public var id: String { group?.id ?? "" }
        public var name: String { group?.name ?? "No group" }
    }

    /// A row of an account's register.
    public struct Row: Sendable, Hashable, Identifiable {
        public enum Kind: Sendable, Hashable { case transaction, transfer }
        public let id: String
        public let kind: Kind
        public let date: String?
        /// The payee, or for a transfer the other account.
        public let payee: String
        /// The account it's in.
        public let account: String
        /// The envelope, "Inflow", "Split (n)", "Transfer" or "Uncategorized"; empty where there's none.
        public let envelope: String
        public let note: String
        public let amount: Int
        public let cleared: Bool
        public let isFuture: Bool
        /// A transaction without a payee, or in a budget account but without an envelope.
        public let incomplete: Bool
        /// A transaction in a budget account with money in no envelope; blank ones aside.
        public let uncategorized: Bool
        let created: Int
    }

    /// The data model version this client knows.
    public static let schema = 1
    public static let inflow = ID.derived("b", "inflow")

    public let space: String
    public let name: String
    public let schema: Int
    /// Plain date; later entries are in the future.
    public let today: String
    /// Today's month index: year × 12 + month − 1.
    public var month: Int { PlainDate.monthIndex(today) }
    /// By order.
    public let accounts: [Account]
    public let groups: [Group]
    /// Every envelope, To Be Budgeted included, by order.
    public let envelopes: [Envelope]
    /// Shown and counted: in a live account, and not hidden occurrences.
    public let transactions: [Transaction]
    /// Between live accounts.
    public let transfers: [Transfer]
    /// Occurrences shown nowhere (§9.5).
    public let hidden: Set<String>
    /// Transactions and transfers hidden because their account isn't live.
    public let orphans: Int
    let moves: [Move]
    let payees: [String: String]
    let accountById: [String: Account]
    private let envelopeById: [String: Envelope]
    /// Each envelope's newest goal that isn't archived.
    private let goalByEnvelope: [String: Goal]
    /// Amounts that count as an envelope's activity, up to today.
    private let effects: [(month: Int, envelope: String, amount: Int)]
    private var monthCache: [Int: [String: Figures]] = [:]
    private var balanceCache: [String: (balance: Int, cleared: Int)]?
    private var registerCache: [String: [Row]] = [:]
    /// Transactions and transfers up to today, by month index.
    private var entriesByMonth: [Int: Entries]?
    private var uncategorizedCache: [String: Int]?
    private var movesByMonth: [Int: [Move]]?
    private var entriesById: (transactions: [String: Transaction], transfers: [String: Transfer])?

    private struct Entries {
        var transactions: [Transaction] = []
        var transfers: [Transfer] = []
    }

    /// The ledger in a replica's space; nil unless its `ledger` record is live.
    convenience init?(_ replica: Replica, space: String, today: String) {
        self.init(replica.records(space), space: space, today: today)
    }

    init?(_ records: [String: [String: Entry]], space: String, today: String) {
        guard let ledger = records["ledger"], Self.isLive(ledger) else { return nil }
        self.space = space
        self.today = today
        name = ledger["name"]?.value?.string ?? ""
        schema = ledger["schema"]?.value?.safeInteger.map(Int.init) ?? Self.schema

        var live: [String: [(id: String, fields: [String: Entry])]] = [:]
        for (id, fields) in records {
            guard let underscore = id.firstIndex(of: "_") else { continue }
            let kind = String(id[..<underscore])
            guard ["a", "g", "b", "p", "t", "x", "m", "r", "o"].contains(kind), ID.isId(kind, id), Self.isLive(fields) else { continue }
            live[kind, default: []].append((id, fields))
        }
        func value(_ fields: [String: Entry], _ field: String) -> JSON? { fields[field]?.value }
        func text(_ fields: [String: Entry], _ field: String) -> String { value(fields, field)?.string ?? "" }
        func flag(_ fields: [String: Entry], _ field: String) -> Bool { value(fields, field)?.bool == true }
        func order(_ fields: [String: Entry]) -> String? { value(fields, "order")?.string.flatMap { OrderKey.isValid($0) ? $0 : nil } }
        func link(_ fields: [String: Entry], _ field: String, _ prefix: String) -> String? {
            value(fields, field)?.string.flatMap { ID.isId(prefix, $0) ? $0 : nil }
        }
        func integer(_ fields: [String: Entry], _ field: String) -> Int { value(fields, field)?.safeInteger.map(Int.init) ?? 0 }
        func created(_ fields: [String: Entry]) -> Int { Int(value(fields, "created")!.safeInteger!) }
        func cleared(_ fields: [String: Entry], _ field: String) -> Bool { value(fields, field)?.string == "cleared" }

        let accounts = (live["a"] ?? []).map { r in
            Account(id: r.id, name: text(r.fields, "name"), type: value(r.fields, "type")?.string == "tracking" ? .tracking : .budget,
                    archived: flag(r.fields, "archived"), order: order(r.fields))
        }.sorted { Self.byOrder(($0.order, $0.id), ($1.order, $1.id)) }
        let accountById: [String: Account] = Dictionary(uniqueKeysWithValues: accounts.map { ($0.id, $0) })
        let groups = (live["g"] ?? []).map { r in Group(id: r.id, name: text(r.fields, "name"), order: order(r.fields)) }
            .sorted { Self.byOrder(($0.order, $0.id), ($1.order, $1.id)) }
        let groupIds = Set(groups.map(\.id))
        let envelopes = (live["b"] ?? []).map { r in
            Envelope(id: r.id, name: text(r.fields, "name"), group: link(r.fields, "group", "g").flatMap { groupIds.contains($0) ? $0 : nil },
                     archived: flag(r.fields, "archived"), favorite: flag(r.fields, "favorite"), note: text(r.fields, "note"),
                     order: order(r.fields))
        }.sorted { Self.byOrder(($0.order, $0.id), ($1.order, $1.id)) }
        let envelopeById = Dictionary(uniqueKeysWithValues: envelopes.map { ($0.id, $0) })
        let liveEnvelope = { (id: String?) in id.flatMap { envelopeById[$0] != nil ? $0 : nil } }
        var goalByEnvelope: [String: Goal] = [:]
        for r in live["o"] ?? [] {
            guard let envelope = liveEnvelope(link(r.fields, "envelope", "b")), !flag(r.fields, "archived") else { continue }
            let goal = Goal(id: r.id, envelope: envelope, kind: Goal.Kind(rawValue: text(r.fields, "type")) ?? .available,
                            target: integer(r.fields, "target"), created: created(r.fields))
            if let best = goalByEnvelope[envelope], (best.created, best.id) > (goal.created, goal.id) { continue }
            goalByEnvelope[envelope] = goal
        }
        let payees = Dictionary(uniqueKeysWithValues: (live["p"] ?? []).map { ($0.id, text($0.fields, "name")) })
        let rules = Dictionary(uniqueKeysWithValues: (live["r"] ?? []).compactMap { r in Rule(value(r.fields, "rule")).map { (r.id, $0) } })

        // Every live transaction, for hiding; those in live accounts are shown unless hidden
        var occurrences: [String: [Occurrence]] = [:]
        var all: [Transaction] = []
        var orphans = 0
        for r in live["t"] ?? [] {
            let date = PlainDate.date(value(r.fields, "date"))
            if let template = link(r.fields, "template", "r"), let occurrence = PlainDate.date(value(r.fields, "occurrence")) {
                let touched = r.fields.values.contains { $0.hlc != HLC.min }
                occurrences[template, default: []].append(Occurrence(id: r.id, occurrence: occurrence, date: date, touched: touched))
            }
            guard let account = link(r.fields, "account", "a"), accountById[account] != nil else {
                orphans += 1
                continue
            }
            let postings = Self.postings(value(r.fields, "postings")).map {
                Posting(envelope: liveEnvelope($0.envelope), amount: $0.amount, note: $0.note)
            }
            all.append(Transaction(id: r.id, created: created(r.fields), account: account, date: date,
                                   payee: link(r.fields, "payee", "p").flatMap { payees[$0] != nil ? $0 : nil },
                                   postings: postings, cleared: cleared(r.fields, "status")))
        }
        var hidden: Set<String> = []
        for (template, list) in occurrences {
            if let rule = rules[template] { hidden.formUnion(hiddenOccurrences(rule, list, today: today)) }
        }
        let transactions = all.filter { !hidden.contains($0.id) }

        var transfers: [Transfer] = []
        for r in live["x"] ?? [] {
            guard let from = link(r.fields, "from", "a"), let to = link(r.fields, "to", "a"),
                  accountById[from] != nil, accountById[to] != nil else {
                orphans += 1
                continue
            }
            transfers.append(Transfer(id: r.id, created: created(r.fields), date: PlainDate.date(value(r.fields, "date")),
                                      from: from, to: to, amount: integer(r.fields, "amount"), note: text(r.fields, "note"),
                                      envelope: liveEnvelope(link(r.fields, "envelope", "b")),
                                      fromCleared: cleared(r.fields, "fromStatus"), toCleared: cleared(r.fields, "toStatus")))
        }

        let moves = (live["m"] ?? []).compactMap { r -> Move? in
            guard let month = PlainDate.month(value(r.fields, "month")) else { return nil }
            let amount = integer(r.fields, "amount")
            return Move(id: r.id, created: created(r.fields), from: liveEnvelope(link(r.fields, "from", "b")),
                        to: liveEnvelope(link(r.fields, "to", "b")), amount: max(amount, 0), month: month, note: text(r.fields, "note"))
        }

        var effects: [(month: Int, envelope: String, amount: Int)] = []
        for t in transactions {
            guard let date = t.date, date <= today, accountById[t.account]!.type != AccountType.tracking else { continue }
            for p in t.postings {
                if let envelope = p.envelope { effects.append((PlainDate.monthIndex(date), envelope, p.amount)) }
            }
        }
        let inflow = envelopeById[Self.inflow] != nil ? Self.inflow : nil
        for t in transfers {
            guard let date = t.date, date <= today else { continue }
            let from = accountById[t.from]!.type, to = accountById[t.to]!.type
            guard from != to, let envelope = t.envelope ?? inflow else { continue }
            effects.append((PlainDate.monthIndex(date), envelope, to == .budget ? t.amount : -t.amount))
        }

        self.accounts = accounts
        self.groups = groups
        self.envelopes = envelopes
        self.transactions = transactions
        self.transfers = transfers
        self.hidden = hidden
        self.orphans = orphans
        self.moves = moves
        self.payees = payees
        self.accountById = accountById
        self.envelopeById = envelopeById
        self.goalByEnvelope = goalByEnvelope
        self.effects = effects
    }

    private static func isLive(_ fields: [String: Entry]) -> Bool {
        fields["created"]?.value?.safeInteger != nil && fields["deleted"]?.value?.bool != true
    }

    /// Sorting by order: by `order`, null last; then record ID.
    private static func byOrder(_ a: (String?, String), _ b: (String?, String)) -> Bool {
        if a.0 == b.0 { return compareUTF8(a.1, b.1) < 0 }
        guard let x = a.0 else { return false }
        guard let y = b.0 else { return true }
        return compareUTF8(x, y) < 0
    }

    /// A `postings` cell; none if any posting has the wrong shape.
    private static func postings(_ v: JSON?) -> [(envelope: String?, amount: Int, note: String)] {
        guard case .array(let items)? = v else { return [] }
        var out: [(envelope: String?, amount: Int, note: String)] = []
        for p in items {
            guard p.isObject, let envelope = p["envelope"], let amount = p["amount"]?.safeInteger, let note = p["note"]?.string
            else { return [] }
            if envelope.isNull {
                out.append((nil, Int(amount), note))
            } else if let id = envelope.string, ID.isId("b", id) {
                out.append((id, Int(amount), note))
            } else {
                return []
            }
        }
        return out
    }

    // MARK: Reading

    public func account(_ id: String) -> Account? { accountById[id] }

    public func envelope(_ id: String) -> Envelope? { envelopeById[id] }

    /// A transaction shown, by ID.
    public func transaction(_ id: String) -> Transaction? { entryIndex.transactions[id] }

    /// A transfer shown, by ID.
    public func transfer(_ id: String) -> Transfer? { entryIndex.transfers[id] }

    private var entryIndex: (transactions: [String: Transaction], transfers: [String: Transfer]) {
        if let entriesById { return entriesById }
        let index = (Dictionary(transactions.map { ($0.id, $0) }) { a, _ in a }, Dictionary(transfers.map { ($0.id, $0) }) { a, _ in a })
        entriesById = index
        return index
    }

    /// The budget's envelope groups, as the web's budget table shows them: every group, then "No group" if it has
    /// envelopes. Archived envelopes and To Be Budgeted are left out.
    public var sections: [Section] {
        let active = envelopes.filter { !$0.archived && $0.id != Self.inflow }
        let grouped = groups.map { g in Section(group: g, envelopes: active.filter { $0.group == g.id }) }
        let ungrouped = active.filter { $0.group == nil }
        return grouped + (ungrouped.isEmpty ? [] : [Section(group: nil, envelopes: ungrouped)])
    }

    public var archivedEnvelopes: [Envelope] {
        envelopes.filter { $0.archived && $0.id != Self.inflow }
    }

    // MARK: Budget

    /// Every envelope's assigned, activity and available for a month index (year × 12 + month − 1), by envelope ID.
    public func figures(month: Int) -> [String: Figures] {
        if let cached = monthCache[month] { return cached }
        var result: [String: Figures] = [:]
        var through: [String: Int] = [:]
        for e in envelopes { result[e.id] = Figures() }
        for e in effects where e.month <= month {
            if e.month == month { result[e.envelope]?.activity += e.amount }
            through[e.envelope, default: 0] += e.amount
        }
        var assignedThrough = 0
        for m in moves where m.month <= month {
            for (envelope, amount) in [(m.to, m.amount), (m.from, -m.amount)] {
                guard let envelope, envelope != Self.inflow, result[envelope] != nil else { continue }
                if m.month == month { result[envelope]!.assigned += amount }
                result[envelope]!.available += amount
                assignedThrough += amount
            }
        }
        for id in result.keys {
            result[id]!.available = id == Self.inflow
                ? (through[id] ?? 0) - assignedThrough
                : result[id]!.available + (through[id] ?? 0)
        }
        monthCache[month] = result
        return result
    }

    /// An envelope's moves in a month, newest first, then by ID.
    public func moves(envelope: String, month: Int) -> [EnvelopeMove] {
        if movesByMonth == nil { movesByMonth = Dictionary(grouping: moves, by: \.month) }
        return (movesByMonth![month] ?? []).filter { $0.from == envelope || $0.to == envelope }
            .sorted { ($0.created, $0.id) > ($1.created, $1.id) }
            .map { m in
                let into = m.to == envelope
                return EnvelopeMove(id: m.id, created: m.created, other: into ? m.from : m.to, amount: into ? m.amount : -m.amount,
                                    note: m.note)
            }
    }

    public func goal(envelope: String) -> Goal? { goalByEnvelope[envelope] }

    /// How far a goal is in a month.
    public func progress(_ goal: Goal, month: Int) -> GoalProgress {
        let f = figures(month: month)[goal.envelope] ?? Figures()
        let current = goal.kind == .available ? f.available : f.assigned
        let fraction = goal.target > 0 ? min(1, Double(max(0, current)) / Double(goal.target)) : 0
        return GoalProgress(current: current, target: goal.target, fraction: fraction, isComplete: current >= goal.target)
    }

    /// Starred envelopes that aren't archived, in envelope order.
    public var favorites: [Envelope] {
        envelopes.filter { $0.favorite && !$0.archived && $0.id != Self.inflow }
    }

    /// The goals to save up of envelopes that aren't archived, in envelope order.
    public var savingsGoals: [Goal] {
        envelopes.compactMap { e in
            guard !e.archived, e.id != Self.inflow, let goal = goalByEnvelope[e.id], goal.kind == .available else { return nil }
            return goal
        }
    }

    /// Money left to assign in a month: what To Be Budgeted holds, less what later months have assigned beyond their own
    /// income.
    public func toBeBudgeted(month: Int) -> Int {
        guard envelopeById[Self.inflow] != nil else { return 0 }
        return figures(month: month)[Self.inflow]!.available - max(0, -futureNet(month: month))
    }

    /// How To Be Budgeted comes about in a month; nil without a To Be Budgeted envelope.
    public func breakdown(month: Int) -> Breakdown? {
        guard envelopeById[Self.inflow] != nil else { return nil }
        return Breakdown(rollover: figures(month: month - 1)[Self.inflow]!.available,
                         inflow: figures(month: month)[Self.inflow]!.activity,
                         assigned: moves.reduce(0) { sum, m in m.month == month ? sum + handedOut(m) : sum },
                         future: futureNet(month: month), available: toBeBudgeted(month: month))
    }

    public struct Breakdown: Sendable, Hashable {
        /// What To Be Budgeted held at the end of the month before.
        public let rollover: Int
        public let inflow: Int
        /// What the envelopes got from To Be Budgeted.
        public let assigned: Int
        /// Income in later months, less what they assigned.
        public let future: Int
        public let available: Int
    }

    private func futureNet(month: Int) -> Int {
        let inflowAfter = effects.reduce(0) { $1.envelope == Self.inflow && $1.month > month ? $0 + $1.amount : $0 }
        let assignedAfter = moves.reduce(0) { sum, m in m.month > month ? sum + handedOut(m) : sum }
        return inflowAfter - assignedAfter
    }

    /// What a move gives the envelopes, not counting To Be Budgeted.
    private func handedOut(_ m: Move) -> Int {
        var amount = 0
        if let to = m.to, to != Self.inflow { amount += m.amount }
        if let from = m.from, from != Self.inflow { amount -= m.amount }
        return amount
    }

    // MARK: Accounts

    /// An account's balance and that of its cleared entries; entries in the future don't count.
    public func balance(_ account: String) -> (balance: Int, cleared: Int) {
        if balanceCache == nil {
            var all: [String: (balance: Int, cleared: Int)] = [:]
            for a in accounts { all[a.id] = (0, 0) }
            for t in transactions where !isFuture(t.date) {
                all[t.account]!.balance += t.amount
                if t.cleared { all[t.account]!.cleared += t.amount }
            }
            for t in transfers where !isFuture(t.date) {
                all[t.from]!.balance -= t.amount
                all[t.to]!.balance += t.amount
                if t.fromCleared { all[t.from]!.cleared -= t.amount }
                if t.toCleared { all[t.to]!.cleared += t.amount }
            }
            balanceCache = all
        }
        return balanceCache![account] ?? (0, 0)
    }

    private func isFuture(_ date: String?) -> Bool {
        date.map { $0 > today } ?? false
    }

    /// An account's register, newest first: undated entries first, then by date, then the later made, then by ID.
    public func register(_ account: String) -> [Row] {
        if let cached = registerCache[account] { return cached }
        guard let a = accountById[account] else { return [] }
        var rows: [Row] = []
        for t in transactions where t.account == account {
            let envelope: String
            if t.postings.count > 1 {
                envelope = "Split (\(t.postings.count))"
            } else if a.type == .tracking {
                envelope = ""
            } else if let id = t.postings.first?.envelope {
                envelope = id == Self.inflow ? "Inflow" : envelopeById[id]!.name
            } else {
                envelope = ""
            }
            let uncategorized = a.type == .budget && Self.lacksEnvelope(t)
            let incomplete = t.payee == nil || a.type == .budget && (t.postings.isEmpty || t.postings.contains { $0.envelope == nil })
            rows.append(Row(id: t.id, kind: .transaction, date: t.date, payee: t.payee.flatMap { payees[$0] } ?? "",
                            account: a.name, envelope: envelope, note: t.postings.count > 1 ? "" : t.postings.first?.note ?? "", amount: t.amount,
                            cleared: t.cleared, isFuture: isFuture(t.date), incomplete: incomplete, uncategorized: uncategorized, created: t.created))
        }
        for t in transfers where t.from == account || t.to == account {
            let inbound = t.to == account
            let other = accountById[inbound ? t.from : t.to]!
            let crossType = accountById[t.from]!.type != accountById[t.to]!.type
            let envelope = crossType ? t.envelope.map { envelopeById[$0]!.name } ?? "Uncategorized" : "Transfer"
            rows.append(Row(id: t.id, kind: .transfer, date: t.date, payee: other.name, account: a.name, envelope: envelope, note: t.note,
                            amount: inbound ? t.amount : -t.amount, cleared: inbound ? t.toCleared : t.fromCleared,
                            isFuture: isFuture(t.date), incomplete: false, uncategorized: false, created: t.created))
        }
        rows.sort(by: Self.newestFirst)
        registerCache[account] = rows
        return rows
    }

    /// What makes up an envelope's activity in a month, newest first: in a transaction, its postings to the envelope; a
    /// transfer between a budget and a tracking account, from the budget account's side.
    public func activity(envelope: String, month: Int) -> [Row] {
        guard envelopeById[envelope] != nil else { return [] }
        let inflow = envelopeById[Self.inflow] != nil ? Self.inflow : nil
        if entriesByMonth == nil {
            var all: [Int: Entries] = [:]
            for t in transactions {
                if let date = t.date, date <= today { all[PlainDate.monthIndex(date), default: Entries()].transactions.append(t) }
            }
            for t in transfers {
                if let date = t.date, date <= today { all[PlainDate.monthIndex(date), default: Entries()].transfers.append(t) }
            }
            entriesByMonth = all
        }
        let entries = entriesByMonth![month] ?? Entries()
        var rows: [Row] = []
        for t in entries.transactions where accountById[t.account]!.type == .budget {
            let postings = t.postings.filter { $0.envelope == envelope }
            guard !postings.isEmpty else { continue }
            rows.append(Row(id: t.id, kind: .transaction, date: t.date, payee: t.payee.flatMap { payees[$0] } ?? "",
                            account: accountById[t.account]!.name, envelope: "", note: postings.count == 1 ? postings[0].note : "",
                            amount: postings.reduce(0) { $0 + $1.amount }, cleared: t.cleared, isFuture: false,
                            incomplete: t.payee == nil, uncategorized: false, created: t.created))
        }
        for t in entries.transfers where (t.envelope ?? inflow) == envelope {
            let from = accountById[t.from]!, to = accountById[t.to]!
            guard from.type != to.type else { continue }
            let (budget, other) = to.type == .budget ? (to, from) : (from, to)
            rows.append(Row(id: t.id, kind: .transfer, date: t.date, payee: other.name, account: budget.name, envelope: "",
                            note: t.note, amount: to.type == .budget ? t.amount : -t.amount,
                            cleared: to.type == .budget ? t.toCleared : t.fromCleared, isFuture: false, incomplete: false,
                            uncategorized: false, created: t.created))
        }
        return rows.sorted(by: Self.newestFirst)
    }

    /// How many of an account's transactions are uncategorized, upcoming ones too: what the web's dashboard counts.
    public func uncategorized(_ account: String) -> Int {
        if uncategorizedCache == nil {
            var all: [String: Int] = [:]
            for t in transactions where accountById[t.account]!.type == .budget && Self.lacksEnvelope(t) {
                all[t.account, default: 0] += 1
            }
            uncategorizedCache = all
        }
        return uncategorizedCache![account] ?? 0
    }

    /// Money in no envelope, unless nothing was entered at all.
    private static func lacksEnvelope(_ t: Transaction) -> Bool {
        let blank = t.payee == nil && t.postings.allSatisfy { $0.envelope == nil && $0.amount == 0 && $0.note.isEmpty }
        return !blank && (t.postings.isEmpty || t.postings.contains { $0.envelope == nil })
    }

    static func newestFirst(_ a: Row, _ b: Row) -> Bool {
        if a.date != b.date {
            guard let x = a.date else { return true }
            guard let y = b.date else { return false }
            return x > y
        }
        if a.created != b.created { return a.created > b.created }
        return compareUTF8(a.id, b.id) > 0
    }
}
