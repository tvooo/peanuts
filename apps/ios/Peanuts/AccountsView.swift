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

/// An account's transactions and transfers, newest first.
struct RegisterView: View {
    @Environment(Peanuts.self) private var peanuts
    let space: String
    let account: String

    var body: some View {
        let model = peanuts.model(space)
        let a = model?.account(account)
        List {
            if let model, let a {
                let balance = model.balance(a.id)
                Section {
                    HStack(spacing: 24) {
                        figure("Balance", balance.balance)
                        figure("Cleared", balance.cleared)
                    }
                    .listRowSeparator(.hidden)
                }
                Section {
                    ForEach(model.register(a.id)) { EntryRow(row: $0) }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Color.pnSurface)
        .overlay {
            if a == nil {
                ContentUnavailableView("No Such Account", systemImage: "questionmark.folder",
                                       description: Text("It was deleted on another device."))
            }
        }
        .navigationTitle(a?.name ?? "Account")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await peanuts.sync() }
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

/// One transaction or transfer: who, when, which envelope, how much, and whether it cleared.
private struct EntryRow: View {
    let row: LedgerModel.Row

    var body: some View {
        let ink = row.isFuture ? Color.pnInkFaint : Color.pnInk
        let muted = row.isFuture ? Color.pnInkFaint : Color.pnInkMuted
        let title = row.payee.isEmpty ? row.note : row.payee
        let meta = [dateLabel(row.date), row.envelope, row.payee.isEmpty ? "" : row.note].filter { !$0.isEmpty }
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
                Text(meta.joined(separator: " · "))
                    .font(.pnMeta)
                    .italic(row.kind == .transfer)
                    .foregroundStyle(muted)
                    .lineLimit(1)
            }
            Spacer()
            Amount(cents: row.amount, inflow: true, faint: row.isFuture)
                .font(.pnBody)
            Image(systemName: row.cleared ? "checkmark.circle.fill" : "circle")
                .font(.system(size: 14))
                .foregroundStyle(row.cleared ? Color.pnPositive : Color.pnInkFaint)
                .accessibilityLabel(row.cleared ? "Cleared" : "Not cleared")
        }
        .listRowBackground(row.incomplete ? Color.pnIssueFill : Color.pnSurface)
    }
}
