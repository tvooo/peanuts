import PeanutsCore
import SwiftUI

/// A month of the budget, grouped and ordered as on the web: what's left to assign, then each envelope's available.
/// An envelope opens its details.
struct BudgetView: View {
    @Environment(Peanuts.self) private var peanuts
    let space: String
    let model: LedgerModel
    @Binding var month: Int?
    @State private var showArchived = false
    /// Collapsed groups' IDs, space-separated; `-` is No group. Kept on this iPhone, not in the ledger.
    @AppStorage("collapsedGroups") private var collapsed = ""
    @Environment(\.entering) private var entering

    var body: some View {
        let m = month ?? model.month
        let figures = model.figures(month: m)
        let archived = model.archivedEnvelopes
        let folded = Set(collapsed.split(separator: " ").map(String.init))
        List {
            Section {
                header(m)
            }
            ForEach(model.sections) { section in
                let key = section.group?.id ?? "-"
                Section {
                    if !folded.contains(key) {
                        ForEach(section.envelopes) { row($0, m, figures) }
                        if section.envelopes.isEmpty, let entering {
                            Button("Add Envelope", systemImage: "plus") {
                                entering.create(NewBudgetRequest(kind: .envelope, group: section.group?.id))
                            }
                            .font(.pnBody)
                            .foregroundStyle(Color.pnSelection)
                            .listRowInsets(.horizontal, ListInset.horizontal)
                            .listRowBackground(Color.pnSurface)
                        }
                    }
                } header: {
                    CollapsibleHeader(section.name, collapsed: folded.contains(key)) {
                        collapsed = folded.symmetricDifference([key]).sorted().joined(separator: " ")
                    } trailing: {
                        Text(formatCurrency(section.envelopes.reduce(0) { $0 + (figures[$1.id]?.available ?? 0) }))
                            .font(.system(size: 14, weight: .semibold))
                            .monospacedDigit()
                            .blurredWhenHidden()
                            .foregroundStyle(Color.pnInkMuted)
                            .padding(.horizontal, 8)
                    }
                }
            }
            if !archived.isEmpty {
                Section {
                    if showArchived {
                        ForEach(archived) { row($0, m, figures) }
                    }
                } header: {
                    CollapsibleHeader("Archived", collapsed: !showArchived) { showArchived.toggle() } trailing: {
                        Text("\(archived.count)").font(.pnMeta).foregroundStyle(Color.pnInkMuted)
                    }
                }
            }
        }
        .listStyle(.plain)
        .listSectionSpacing(0)
        .scrollContentBackground(.hidden)
    }

    private func row(_ envelope: LedgerModel.Envelope, _ month: Int, _ figures: [String: LedgerModel.Figures]) -> some View {
        NavigationLink {
            EnvelopeView(space: space, envelope: envelope.id, month: month)
        } label: {
            HStack {
                Text(envelope.name).font(.pnBody).foregroundStyle(Color.pnInk).lineLimit(1)
                Spacer()
                AvailableChip(cents: figures[envelope.id]?.available ?? 0)
            }
        }
        .listRowInsets(.horizontal, ListInset.horizontal)
        .listRowBackground(Color.pnSurface)
        .swipeActions(edge: .leading) {
            if entering != nil, !envelope.archived {
                Button(envelope.favorite ? "Unfavorite" : "Favorite", systemImage: envelope.favorite ? "star.slash" : "star") {
                    _ = try? peanuts.setFavorite(!envelope.favorite, envelope: envelope.id, in: space)
                }
                .tint(Color.pnIssue)
            }
        }
        .swipeActions {
            if let entering {
                let overspent = (figures[envelope.id]?.available ?? 0) < 0
                Button(overspent ? "Cover" : "Move", systemImage: "arrow.left.arrow.right") {
                    entering.move(overspent ? .cover(envelope.id, month: month, in: model)
                              : MovePrefill(month: month, from: LedgerModel.inflow, to: envelope.id))
                }
                .tint(Color.pnSelection)
            }
        }
    }

    private func header(_ m: Int) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 4) {
                Button("Previous Month", systemImage: "chevron.left") { month = m - 1 }
                Text(monthLabel(m))
                    .font(.pnSection)
                    .monospacedDigit()
                    .frame(minWidth: 96)
                Button("Next Month", systemImage: "chevron.right") { month = m + 1 }
                Spacer()
                if m != model.month {
                    Button("Today") { month = nil }
                        .font(.pnBody)
                }
                if let entering {
                    Menu("New", systemImage: "plus") {
                        Button("New Envelope", systemImage: "envelope") {
                            entering.create(NewBudgetRequest(kind: .envelope, group: model.groups.first?.id))
                        }
                        Button("New Group", systemImage: "folder.badge.plus") { entering.create(NewBudgetRequest(kind: .group)) }
                    }
                    Button("Move Money", systemImage: "arrow.left.arrow.right") {
                        entering.move(model.toBeBudgeted(month: m) < 0 ? .refill(month: m, in: model)
                                  : MovePrefill(month: m, from: LedgerModel.inflow))
                    }
                }
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .tint(Color.pnInk)
            if let breakdown = model.breakdown(month: m) {
                ToBeBudgeted(breakdown: breakdown)
            }
        }
        .padding(.vertical, 4)
        .listRowInsets(.horizontal, ListInset.horizontal)
        .listRowSeparator(.hidden)
    }
}

/// A new envelope, in a group, or a new group.
struct NewBudgetView: View {
    @Environment(Peanuts.self) private var peanuts
    @Environment(\.dismiss) private var dismiss
    let space: String
    let request: NewBudgetRequest
    /// Runs with what was added, to undo.
    let added: (Peanuts.Change, String) -> Void
    @State private var name = ""
    @State private var group: String?
    @State private var failure: String?
    @FocusState private var naming: Bool
    @AppStorage("collapsedGroups") private var collapsed = ""

    init(space: String, request: NewBudgetRequest, added: @escaping (Peanuts.Change, String) -> Void) {
        self.space = space
        self.request = request
        self.added = added
        _group = State(initialValue: request.group)
    }

    private var isEnvelope: Bool { request.kind == .envelope }
    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $name)
                        .focused($naming)
                        .submitLabel(.done)
                        .onSubmit(save)
                } footer: {
                    Text(isEnvelope ? "An envelope holds money for one purpose." : "Groups keep related envelopes together.")
                }
                if isEnvelope, let model = peanuts.model(space) {
                    Section {
                        Picker("Group", selection: $group) {
                            ForEach(model.groups) { Text($0.name).tag(String?.some($0.id)) }
                            Text("No group").tag(String?.none)
                        }
                    }
                }
            }
            .font(.pnBody)
            .navigationTitle(isEnvelope ? "New Envelope" : "New Group")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add", systemImage: "checkmark") { save() }
                        .disabled(trimmed.isEmpty)
                }
            }
        }
        .presentationDetents([.medium])
        .task { naming = true }
        .alert("Couldn’t Add", isPresented: Binding { failure != nil } set: { if !$0 { failure = nil } }) {
            Button("OK") { failure = nil }
        } message: {
            Text(failure ?? "")
        }
    }

    private func save() {
        guard !trimmed.isEmpty else { return }
        do {
            if isEnvelope {
                added(try peanuts.addEnvelope(named: trimmed, group: group, in: space), "Added")
                // So that it shows
                collapsed = collapsed.split(separator: " ").filter { $0 != group ?? "-" }.joined(separator: " ")
            } else {
                added(try peanuts.addGroup(named: trimmed, in: space), "Added")
            }
            dismiss()
        } catch {
            failure = "\(error)"
        }
    }
}

/// "Available to budget", and how it comes about.
private struct ToBeBudgeted: View {
    let breakdown: LedgerModel.Breakdown
    @State private var open = false

    var body: some View {
        let available = breakdown.available
        Button { open = true } label: {
            VStack(alignment: .leading, spacing: 2) {
                Label12("Available to budget")
                Text(formatCurrency(available))
                    .font(.system(size: 18, weight: .semibold))
                    .monospacedDigit()
                    .blurredWhenHidden()
                    .foregroundStyle(available < 0 ? Color.pnNegativeInk : available > 0 ? Color.pnPositiveInk : Color.pnInk)
            }
        }
        .buttonStyle(.plain)
        .popover(isPresented: $open) {
            VStack(spacing: 8) {
                line("Rollover from last month", formatCurrency(breakdown.rollover), Color.pnPositiveInk)
                line("Inflow this month", "+" + formatCurrency(breakdown.inflow), Color.pnPositiveInk)
                line("Assigned this month", "-" + formatCurrency(breakdown.assigned), Color.pnInk)
                if breakdown.future != 0 {
                    line("Assigned in the future", (breakdown.future >= 0 ? "+" : "") + formatCurrency(breakdown.future),
                         breakdown.future >= 0 ? Color.pnPositiveInk : Color.pnInk)
                }
                Divider().overlay(Color.pnLine)
                line("Available", formatCurrency(available), Color.pnInk).fontWeight(.medium)
            }
            .font(.system(size: 14))
            .padding(12)
            .frame(width: 288)
            .presentationCompactAdaptation(.popover)
        }
    }

    private func line(_ label: String, _ value: String, _ tone: Color) -> some View {
        HStack {
            Text(label).foregroundStyle(Color.pnInkMuted)
            Spacer()
            Text(value).monospacedDigit().blurredWhenHidden().foregroundStyle(tone)
        }
    }
}
