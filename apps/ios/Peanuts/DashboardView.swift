import PeanutsCore
import SwiftUI

/// Where the ledger stands, as on the web's dashboard: net worth and the accounts' totals, what needs attention this month,
/// what the starred envelopes have left, and the savings goals.
struct DashboardView: View {
    let space: String
    let model: LedgerModel
    /// Shows this month's budget.
    let openBudget: () -> Void
    @Environment(\.entering) private var entering

    private struct Overspent: Identifiable {
        let envelope: LedgerModel.Envelope
        let group: String
        let available: Int
        var id: String { envelope.id }
    }

    private struct Uncategorized: Identifiable {
        let account: LedgerModel.Account
        let count: Int
        var id: String { account.id }
    }

    var body: some View {
        let month = model.month
        let open = model.accounts.filter { !$0.archived }
        let tracking = open.filter { $0.type == .tracking }
        let available = model.toBeBudgeted(month: month)
        let figures = model.figures(month: month)
        let overspent = model.sections.flatMap { s in
            s.envelopes.compactMap { e in
                figures[e.id].flatMap { $0.available < 0 ? Overspent(envelope: e, group: s.name, available: $0.available) : nil }
            }
        }
        let uncategorized = open.compactMap { a in
            let count = model.uncategorized(a.id)
            return count > 0 ? Uncategorized(account: a, count: count) : nil
        }
        List {
            Section {
                VStack(alignment: .leading, spacing: 2) {
                    Label12("Net worth")
                    Text(formatCurrency(total(open)))
                        .font(.pnPageTitle)
                        .monospacedDigit()
                        .blurredWhenHidden(radius: 8)
                        .foregroundStyle(total(open) < 0 ? Color.pnNegativeInk : Color.pnInk)
                }
                .padding(.vertical, 4)
                Button(action: openBudget) {
                    figure("Available to budget", available, available < 0 ? Color.pnNegativeInk : Color.pnPositiveInk)
                }
                figure("Budget accounts", total(open.filter { $0.type == .budget }))
                if !tracking.isEmpty {
                    figure("Tracking accounts", total(tracking))
                }
            }
            Section {
                if available >= 0 && overspent.isEmpty && uncategorized.isEmpty {
                    Label {
                        Text("Nothing to do. Everything is categorized and covered.").foregroundStyle(Color.pnInkMuted)
                    } icon: {
                        Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.pnPositive)
                    }
                    .font(.pnBody)
                }
                if available < 0 {
                    Button(action: openBudget) {
                        HStack {
                            item("More assigned than you have", "This month’s budget", available)
                            Image(systemName: "chevron.forward")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(Color.pnInkFaint)
                        }
                    }
                    .swipeActions {
                        if let entering {
                            Button("Fix", systemImage: "arrow.left.arrow.right") { entering.move(.refill(month: month, in: model)) }
                                .tint(Color.pnSelection)
                        }
                    }
                }
                ForEach(overspent) { o in
                    NavigationLink {
                        EnvelopeView(space: space, envelope: o.envelope.id, month: month)
                    } label: {
                        item("\(o.envelope.name) is overspent", o.group, o.available)
                    }
                    .swipeActions {
                        if let entering {
                            Button("Cover", systemImage: "arrow.left.arrow.right") {
                                entering.move(.cover(o.envelope.id, month: month, in: model))
                            }
                            .tint(Color.pnSelection)
                        }
                    }
                }
                ForEach(uncategorized) { u in
                    NavigationLink {
                        RegisterView(space: space, account: u.account.id, uncategorized: true)
                    } label: {
                        item("\(u.count) uncategorized \(u.count == 1 ? "transaction" : "transactions")", u.account.name, nil)
                    }
                }
            } header: {
                Label12("Needs attention")
            }
            let favorites = model.favorites
            if !favorites.isEmpty {
                Section {
                    ForEach(favorites) { favorite($0, month, figures[$0.id]?.available ?? 0) }
                } header: {
                    Label12("Favorites")
                }
            }
            let goals = model.savingsGoals
            if !goals.isEmpty {
                Section {
                    ForEach(goals) { goal in
                        NavigationLink {
                            EnvelopeView(space: space, envelope: goal.envelope, month: month)
                        } label: {
                            saving(model.envelope(goal.envelope)?.name ?? "", model.progress(goal, month: month))
                        }
                    }
                } header: {
                    Label12("Savings goals")
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.pnGround)
    }

    private func favorite(_ envelope: LedgerModel.Envelope, _ month: Int, _ available: Int) -> some View {
        NavigationLink {
            EnvelopeView(space: space, envelope: envelope.id, month: month)
        } label: {
            HStack {
                Text(envelope.name).font(.pnBody).foregroundStyle(Color.pnInk).lineLimit(1)
                Spacer()
                AvailableChip(cents: available)
            }
        }
        .swipeActions {
            if let entering {
                Button(available < 0 ? "Cover" : "Move", systemImage: "arrow.left.arrow.right") {
                    entering.move(available < 0 ? .cover(envelope.id, month: month, in: model)
                                  : MovePrefill(month: month, from: LedgerModel.inflow, to: envelope.id))
                }
                .tint(Color.pnSelection)
            }
        }
    }

    private func total(_ accounts: [LedgerModel.Account]) -> Int {
        accounts.reduce(0) { $0 + model.balance($1.id).balance }
    }

    private func figure(_ label: String, _ cents: Int, _ tone: Color? = nil) -> some View {
        HStack {
            Text(label).foregroundStyle(Color.pnInkMuted)
            Spacer()
            Text(formatCurrency(cents))
                .monospacedDigit()
                .blurredWhenHidden()
                .foregroundStyle(tone ?? (cents < 0 ? Color.pnNegativeInk : Color.pnInk))
        }
        .font(.pnBody)
    }

    private func saving(_ name: String, _ progress: LedgerModel.GoalProgress) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(name).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.pnInk).lineLimit(1)
                Spacer()
                Text("\(formatCurrency(progress.current)) of \(formatCurrency(progress.target))")
                    .font(.pnMeta)
                    .monospacedDigit()
                    .blurredWhenHidden()
                    .foregroundStyle(Color.pnInkMuted)
            }
            HStack(spacing: 10) {
                ProgressView(value: progress.fraction).tint(Color.pnPositive)
                Text(percentLabel(progress.fraction))
                    .font(.pnMeta)
                    .monospacedDigit()
                    .foregroundStyle(Color.pnInkMuted)
                    .frame(width: 40, alignment: .trailing)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private func item(_ title: String, _ detail: String, _ amount: Int?) -> some View {
        HStack(spacing: 12) {
            Image(systemName: "exclamationmark.circle").font(.system(size: 16)).foregroundStyle(Color.pnIssue)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.pnInk).lineLimit(1)
                Text(detail).font(.pnMeta).foregroundStyle(Color.pnInkMuted).lineLimit(1)
            }
            Spacer()
            if let amount {
                Text(formatCurrency(amount)).font(.pnBody).monospacedDigit().blurredWhenHidden().foregroundStyle(Color.pnNegativeInk)
            }
        }
    }
}
