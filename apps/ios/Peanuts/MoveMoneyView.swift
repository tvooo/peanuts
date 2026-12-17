import PeanutsCore
import SwiftUI

extension MovePrefill {
    /// Covers an overspent envelope: from Available to budget if that has enough, else from the envelope with the most.
    static func cover(_ envelope: String, month: Int, in model: LedgerModel) -> MovePrefill {
        let short = max(0, -model.available(envelope, month: month))
        let from = model.toBeBudgeted(month: month) >= short ? LedgerModel.inflow
            : model.richest(month: month, except: [envelope]) ?? LedgerModel.inflow
        return MovePrefill(month: month, from: from, to: envelope, amount: short)
    }

    /// What a goal still needs, from Available to budget.
    static func fund(_ goal: LedgerModel.Goal, month: Int, in model: LedgerModel) -> MovePrefill {
        let progress = model.progress(goal, month: month)
        return MovePrefill(month: month, from: LedgerModel.inflow, to: goal.envelope, amount: max(0, progress.target - progress.current))
    }

    /// Makes up for assigning more than there is, from the envelope with the most available.
    static func refill(month: Int, in model: LedgerModel) -> MovePrefill {
        MovePrefill(month: month, from: model.richest(month: month, except: []), to: LedgerModel.inflow,
                    amount: max(0, -model.toBeBudgeted(month: month)))
    }
}

/// Money moved from one envelope to another for a month, with what each will have after.
struct MoveMoneyView: View {
    @Environment(Peanuts.self) private var peanuts
    @Environment(\.dismiss) private var dismiss
    let space: String
    let prefill: MovePrefill
    /// Runs with the move, to undo.
    let moved: (Peanuts.Change) -> Void

    @State private var cents = 0
    @State private var from: String?
    @State private var to: String?
    @State private var note = ""
    @State private var started = false
    @State private var failure: String?

    private enum Side: Hashable { case from, to }

    var body: some View {
        NavigationStack {
            if let model = peanuts.model(space) {
                form(model)
                    .navigationDestination(for: Side.self) { side in
                        EnvelopePicker(model: model, month: prefill.month, selection: side == .from ? $from : $to,
                                       except: side == .from ? to : from)
                    }
                    .onAppear {
                        guard !started else { return }
                        started = true
                        cents = prefill.amount
                        from = prefill.from
                        to = prefill.to
                    }
            }
        }
        .alert("Couldn’t Move", isPresented: Binding { failure != nil } set: { if !$0 { failure = nil } }) {
            Button("OK") { failure = nil }
        } message: {
            Text(failure ?? "")
        }
    }

    private func form(_ model: LedgerModel) -> some View {
        Form {
            Section {
                AmountField(cents: $cents, autofocus: prefill.amount == 0)
                    .listRowBackground(Color.clear)
            }
            Section {
                side("From", .from, from, -cents, model)
                side("To", .to, to, cents, model)
                TextField("Note", text: $note)
            }
            .font(.pnBody)
        }
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("Move Money")
        .navigationSubtitle(monthLabel(prefill.month))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel", systemImage: "xmark") { dismiss() }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button("Move", systemImage: "checkmark") { save() }
                    .disabled(cents == 0 || from == nil || to == nil || from == to)
            }
        }
    }

    /// One side of the move: the envelope, and what it has now and will have after.
    private func side(_ label: String, _ side: Side, _ envelope: String?, _ change: Int, _ model: LedgerModel) -> some View {
        NavigationLink(value: side) {
            if let envelope {
                let now = model.available(envelope, month: prefill.month)
                VStack(alignment: .leading, spacing: 4) {
                    LabeledContent(label) {
                        Text(model.envelopeName(envelope)).foregroundStyle(Color.pnInk).lineLimit(1)
                    }
                    HStack(spacing: 6) {
                        Spacer()
                        AvailableChip(cents: now)
                        if change != 0 {
                            Image(systemName: "arrow.right").font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(Color.pnInkFaint)
                            AvailableChip(cents: now + change)
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(change == 0 ? "Has \(formatCurrency(now))"
                                        : "Has \(formatCurrency(now)), then \(formatCurrency(now + change))")
                }
            } else {
                LabeledContent(label) { Text("Choose").foregroundStyle(Color.pnInkFaint) }
            }
        }
    }

    private func save() {
        guard let from, let to else { return }
        do {
            if let change = try peanuts.move(cents, from: from, to: to, month: prefill.month, note: note, in: space) {
                moved(change)
            }
            dismiss()
        } catch {
            failure = "\(error)"
        }
    }
}
