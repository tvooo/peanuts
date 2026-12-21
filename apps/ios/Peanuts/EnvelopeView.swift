import PeanutsCore
import SwiftUI

/// An envelope in a month: what it was assigned, its activity and what's left; its note and goal; then the moves and
/// entries of the month.
struct EnvelopeView: View {
    @Environment(Peanuts.self) private var peanuts
    let space: String
    let envelope: String
    let month: Int
    @Environment(\.entering) private var entering

    var body: some View {
        let model = peanuts.model(space)
        let e = model?.envelope(envelope)
        List {
            if let model, let e {
                let f = model.figures(month: month)[envelope] ?? .init()
                let moves = model.moves(envelope: envelope, month: month)
                let rows = model.activity(envelope: envelope, month: month)
                Section {
                    figure("Assigned") { Amount(cents: f.assigned) }
                    figure("Activity") { Amount(cents: f.activity, inflow: true) }
                    figure("Available") { AvailableChip(cents: f.available) }
                    if let entering, f.available < 0 {
                        action("Cover", -f.available) { entering.move(.cover(envelope, month: month, in: model)) }
                    }
                }
                if !e.note.isEmpty {
                    Section {
                        Text(e.note)
                            .font(.pnBody)
                            .listRowInsets(.horizontal, ListInset.horizontal)
                    } header: {
                        SectionBand { Label12("Note") }
                    }
                }
                if let goal = model.goal(envelope: envelope) {
                    let progress = model.progress(goal, month: month)
                    Section {
                        GoalRow(goal: goal, progress: progress)
                            .listRowInsets(.horizontal, ListInset.horizontal)
                        if let entering, !progress.isComplete {
                            action("Assign", progress.target - progress.current) {
                                entering.move(.fund(goal, month: month, in: model))
                            }
                        }
                    } header: {
                        SectionBand { Label12("Goal") }
                    }
                }
                Section {
                    ForEach(moves) { MoveRow(move: $0, other: name(of: $0.other, in: model)) }
                    if moves.isEmpty { empty("No money moved this month.") }
                } header: {
                    SectionBand { Label12("Moves") }
                }
                Section {
                    ForEach(rows) { EditableEntry(space: space, row: $0, detail: $0.account, dated: true) }
                    if rows.isEmpty { empty("Nothing this month.") }
                } header: {
                    SectionBand { Label12("Activity") }
                }
            }
        }
        .listStyle(.plain)
        .listSectionSpacing(0)
        .scrollContentBackground(.hidden)
        .background(Color.pnSurface)
        .overlay {
            if e == nil {
                ContentUnavailableView("No Such Envelope", systemImage: "questionmark.folder",
                                       description: Text("It was deleted on another device."))
            }
        }
        .navigationTitle(e?.name ?? "Envelope")
        .navigationSubtitle(monthLabel(month))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let entering, let e {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(e.favorite ? "Unfavorite" : "Favorite", systemImage: e.favorite ? "star.fill" : "star") {
                        _ = try? peanuts.setFavorite(!e.favorite, envelope: envelope, in: space)
                    }
                    .tint(e.favorite ? Color.pnIssue : nil)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu("Add", systemImage: "plus") {
                        Button("Add Transaction", systemImage: "cart") { entering.add(AddPrefill(envelope: envelope)) }
                        Button("Move Money", systemImage: "arrow.left.arrow.right") {
                            entering.move(MovePrefill(month: month, from: LedgerModel.inflow, to: envelope))
                        }
                    }
                }
            }
        }
        .refreshable { await peanuts.sync() }
    }

    /// A button that moves money for this envelope.
    private func action(_ verb: String, _ cents: Int, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Label {
                HStack(spacing: 4) {
                    Text(verb)
                    Text(formatCurrency(cents)).monospacedDigit().blurredWhenHidden()
                }
            } icon: {
                Image(systemName: "arrow.left.arrow.right")
            }
            .font(.system(size: 15, weight: .semibold))
        }
        .listRowInsets(.horizontal, ListInset.horizontal)
    }

    /// As the web names the other side of a move.
    private func name(of other: String?, in model: LedgerModel) -> String {
        guard let other, let e = model.envelope(other) else { return "Unknown envelope" }
        return other == LedgerModel.inflow ? "Inflow" : e.name
    }

    private func figure(_ label: String, @ViewBuilder value: () -> some View) -> some View {
        HStack {
            Text(label).foregroundStyle(Color.pnInkMuted)
            Spacer()
            value()
        }
        .font(.pnBody)
        .listRowInsets(.horizontal, ListInset.horizontal)
    }

    private func empty(_ text: String) -> some View {
        Text(text)
            .font(.pnBody)
            .foregroundStyle(Color.pnInkMuted)
            .listRowInsets(.horizontal, ListInset.horizontal)
    }
}

/// What a goal asks for, and how far the month got: amber until reached, then green.
private struct GoalRow: View {
    let goal: LedgerModel.Goal
    let progress: LedgerModel.GoalProgress

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(goal.kind == .available ? "Save up" : "Assign each month").foregroundStyle(Color.pnInkMuted)
                Spacer()
                Text(formatCurrency(goal.target)).monospacedDigit().blurredWhenHidden()
            }
            .font(.pnBody)
            ProgressView(value: progress.fraction)
                .tint(progress.isComplete ? Color.pnPositive : Color.pnIssue)
            HStack {
                Text(formatCurrency(progress.current)).monospacedDigit().blurredWhenHidden()
                Spacer()
                Text(progress.isComplete ? "Reached" : percentLabel(progress.fraction))
                    .monospacedDigit()
                    .foregroundStyle(progress.isComplete ? Color.pnPositiveInk : Color.pnInkMuted)
            }
            .font(.pnMeta)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

/// A move as the web lists it: when it was made, where the money came from or went, its note, and the amount.
private struct MoveRow: View {
    let move: LedgerModel.EnvelopeMove
    let other: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(madeLabel(move.created))
                .font(.pnMeta)
                .monospacedDigit()
                .foregroundStyle(Color.pnInkMuted)
                .frame(width: 48, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(move.amount > 0 ? "From" : "To") \(other)").font(.pnBody).lineLimit(1)
                if !move.note.isEmpty {
                    Text(move.note).font(.pnMeta).foregroundStyle(Color.pnInkMuted).lineLimit(1)
                }
            }
            Spacer()
            Amount(cents: move.amount).font(.pnBody)
        }
        .listRowInsets(.horizontal, ListInset.horizontal)
        .accessibilityElement(children: .combine)
    }
}
