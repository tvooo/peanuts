import PeanutsCore
import SwiftUI

/// Accounts and their balances, as in the web's sidebar: open budget accounts, tracking accounts, then archived ones.
struct AccountsView: View {
    let space: String
    let model: LedgerModel
    @State private var showArchived = false

    var body: some View {
        let open = model.accounts.filter { !$0.archived }
        let budget = open.filter { $0.type == .budget }
        let tracking = open.filter { $0.type == .tracking }
        let archived = model.accounts.filter(\.archived)
        List {
            Section {
                ForEach(budget) { row($0) }
                if budget.isEmpty {
                    Text("No accounts yet.").font(.pnBody).foregroundStyle(Color.pnInkMuted)
                }
            } header: {
                Label12("Accounts")
            }
            if !tracking.isEmpty {
                Section {
                    ForEach(tracking) { row($0) }
                } header: {
                    Label12("Tracking")
                }
            }
            if !archived.isEmpty {
                Section {
                    if showArchived { ForEach(archived) { row($0) } }
                } header: {
                    Button { showArchived.toggle() } label: {
                        HStack(spacing: 4) {
                            Label12("Archived")
                            Image(systemName: showArchived ? "chevron.down" : "chevron.right")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(Color.pnInkMuted)
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.pnGround)
    }

    private func row(_ account: LedgerModel.Account) -> some View {
        let balance = model.balance(account.id).balance
        return NavigationLink {
            RegisterView(space: space, account: account.id)
        } label: {
            HStack {
                Text(account.name).font(.pnBody).foregroundStyle(Color.pnInk).lineLimit(1)
                Spacer()
                Text(formatCurrency(balance))
                    .font(.pnMeta)
                    .monospacedDigit()
                    .foregroundStyle(balance < 0 ? Color.pnNegativeInk : Color.pnInk)
            }
        }
    }
}

/// An account's transactions and transfers, newest first: what's upcoming, folded away, then by day. Or only its
/// uncategorized transactions, by day.
struct RegisterView: View {
    @Environment(Peanuts.self) private var peanuts
    let space: String
    let account: String
    var uncategorized = false
    @AppStorage("showUpcoming") private var showUpcoming = false
    @Environment(\.entering) private var entering

    var body: some View {
        let model = peanuts.model(space)
        let a = model?.account(account)
        List {
            if let model, let a {
                let balance = model.balance(a.id)
                let rows = uncategorized ? model.register(a.id).filter(\.uncategorized) : model.register(a.id)
                let upcoming = uncategorized ? [] : rows.filter(\.isFuture)
                if !uncategorized {
                    Section {
                        HStack(spacing: 24) {
                            figure("Balance", balance.balance)
                            figure("Cleared", balance.cleared)
                        }
                        .listRowInsets(.horizontal, ListInset.horizontal)
                        .listRowSeparator(.hidden)
                    }
                } else if rows.isEmpty {
                    Text("Everything is categorized.")
                        .font(.pnBody)
                        .foregroundStyle(Color.pnInkMuted)
                        .listRowInsets(.horizontal, ListInset.horizontal)
                }
                if !upcoming.isEmpty {
                    Section {
                        if showUpcoming {
                            ForEach(upcoming) {
                                EditableEntry(space: space, row: $0, detail: $0.envelope, dated: true, account: account)
                            }
                        }
                    } header: {
                        CollapsibleHeader("Upcoming", collapsed: !showUpcoming) { showUpcoming.toggle() } trailing: {
                            Text("\(upcoming.count)").font(.pnMeta).foregroundStyle(Color.pnInkMuted)
                        }
                    }
                }
                ForEach(days(uncategorized ? rows : rows.filter { !$0.isFuture })) { day in
                    Section {
                        ForEach(day.rows) { EditableEntry(space: space, row: $0, detail: $0.envelope, account: account) }
                    } header: {
                        SectionBand { Label12(dayLabel(day.date, today: model.today)) }
                    }
                }
            }
        }
        .listStyle(.plain)
        .listSectionSpacing(0)
        .scrollContentBackground(.hidden)
        .background(Color.pnSurface)
        .overlay {
            if a == nil {
                ContentUnavailableView("No Such Account", systemImage: "questionmark.folder",
                                       description: Text("It was deleted on another device."))
            }
        }
        .navigationTitle(uncategorized ? "Uncategorized" : a?.name ?? "Account")
        .navigationSubtitle(uncategorized ? a?.name ?? "" : "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let entering, a?.archived == false {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Add Transaction", systemImage: "plus") { entering.add(AddPrefill(account: account)) }
                }
            }
        }
        .refreshable { await peanuts.sync() }
    }

    private struct Day: Identifiable {
        let date: String?
        var rows: [LedgerModel.Row]
        var id: String { date ?? "" }
    }

    /// Rows in a row on the same date, together.
    private func days(_ rows: [LedgerModel.Row]) -> [Day] {
        var out: [Day] = []
        for r in rows {
            if let last = out.last, last.date == r.date {
                out[out.count - 1].rows.append(r)
            } else {
                out.append(Day(date: r.date, rows: [r]))
            }
        }
        return out
    }

    private func figure(_ label: String, _ cents: Int) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Label12(label)
            Text(formatCurrency(cents))
                .font(.system(size: 18, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(cents < 0 ? Color.pnNegativeInk : Color.pnInk)
        }
    }
}

/// An entry's row that opens it to edit, deletes it with a swipe and, in a register, marks it cleared or not; a plain row
/// where the ledger can't be changed.
struct EditableEntry: View {
    @Environment(Peanuts.self) private var peanuts
    @Environment(\.entering) private var entering
    let space: String
    let row: LedgerModel.Row
    let detail: String
    var dated = false
    /// The register's account: where clearing applies, and the side a transfer is seen from.
    var account: String?

    var body: some View {
        let label = EntryRow(row: row, detail: detail, dated: dated)
        if let entering {
            Button { entering.edit(EditRequest(record: row.id, account: account)) } label: { label }
                .listRowInsets(.horizontal, ListInset.horizontal)
                .listRowBackground(row.incomplete ? Color.pnIssueFill : Color.pnSurface)
                .swipeActions(edge: .trailing) {
                    Button("Delete", systemImage: "trash", role: .destructive) {
                        if let change = try? peanuts.delete(row.id, in: space) { entering.done(change, "Deleted") }
                    }
                }
                .swipeActions(edge: .leading) {
                    if account != nil {
                        Button(row.cleared ? "Uncleared" : "Cleared", systemImage: row.cleared ? "circle" : "checkmark.circle") {
                            toggleCleared()
                        }
                        .tint(Color.pnPositive)
                    }
                }
        } else {
            label
        }
    }

    private func toggleCleared() {
        guard var entry = peanuts.model(space)?.entry(row.id, account: account) else { return }
        entry.cleared.toggle()
        _ = try? peanuts.edit(row.id, to: entry, in: space)
    }
}

/// One transaction or transfer: who, which envelope or account, how much, and whether it cleared.
struct EntryRow: View {
    let row: LedgerModel.Row
    /// Where the money went or came from: an envelope or an account.
    let detail: String
    /// Whether to show its date, where no header does.
    var dated = false

    var body: some View {
        let ink = row.isFuture ? Color.pnInkFaint : Color.pnInk
        let muted = row.isFuture ? Color.pnInkFaint : Color.pnInkMuted
        let title = row.payee.isEmpty ? row.note : row.payee
        let meta = [dated ? dateLabel(row.date) : "", detail, row.payee.isEmpty ? "" : row.note].filter { !$0.isEmpty }
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    if row.kind == .transfer {
                        Image(systemName: "arrow.left.arrow.right").font(.system(size: 11)).foregroundStyle(muted)
                    }
                    Text(title.isEmpty ? "No payee" : title)
                        .font(.pnBody)
                        .foregroundStyle(title.isEmpty ? Color.pnInkFaint : ink)
                        .lineLimit(1)
                }
                if !meta.isEmpty {
                    Text(meta.joined(separator: " · "))
                        .font(.pnMeta)
                        .italic(row.kind == .transfer)
                        .foregroundStyle(muted)
                        .lineLimit(1)
                }
            }
            Spacer()
            Amount(cents: row.amount, inflow: true, faint: row.isFuture)
                .font(.pnBody)
            Image(systemName: row.cleared ? "checkmark.circle.fill" : "circle")
                .font(.system(size: 14))
                .foregroundStyle(row.cleared ? Color.pnPositive : Color.pnInkFaint)
                .accessibilityLabel(row.cleared ? "Cleared" : "Not cleared")
        }
        .listRowInsets(.horizontal, ListInset.horizontal)
        .listRowBackground(row.incomplete ? Color.pnIssueFill : Color.pnSurface)
    }
}
