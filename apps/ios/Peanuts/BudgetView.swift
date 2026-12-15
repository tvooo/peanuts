import PeanutsCore
import SwiftUI

/// A month of the budget, grouped and ordered as on the web: what's left to assign, then each envelope's assigned,
/// activity and available.
struct BudgetView: View {
    let model: LedgerModel
    @Binding var month: Int?
    @State private var showArchived = false

    var body: some View {
        let m = month ?? model.month
        let figures = model.figures(month: m)
        let archived = model.archivedEnvelopes
        List {
            Section {
                header(m)
            }
            ForEach(model.sections) { section in
                Section {
                    GroupRow(section: section, figures: figures)
                    ForEach(section.envelopes) { e in
                        EnvelopeRow(name: e.name, figures: figures[e.id] ?? .init())
                    }
                }
            }
            if !archived.isEmpty {
                Section {
                    Button(showArchived ? "Hide archived (\(archived.count))" : "Show archived (\(archived.count))") {
                        showArchived.toggle()
                    }
                    .font(.pnMeta)
                    .foregroundStyle(Color.pnInkMuted)
                    if showArchived {
                        ForEach(archived) { e in
                            EnvelopeRow(name: e.name, figures: figures[e.id] ?? .init())
                        }
                    }
                }
            }
        }
        .listStyle(.plain)
        .listSectionSpacing(0)
        .scrollContentBackground(.hidden)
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
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .tint(Color.pnInk)
            if let breakdown = model.breakdown(month: m) {
                ToBeBudgeted(breakdown: breakdown)
            }
        }
        .padding(.vertical, 4)
        .listRowSeparator(.hidden)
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
            Text(value).monospacedDigit().foregroundStyle(tone)
        }
    }
}

/// An envelope group's name and totals, tinted.
private struct GroupRow: View {
    let section: LedgerModel.Section
    let figures: [String: LedgerModel.Figures]

    var body: some View {
        let total = section.envelopes.reduce(into: LedgerModel.Figures()) { sum, e in
            let f = figures[e.id] ?? .init()
            sum.assigned += f.assigned
            sum.activity += f.activity
            sum.available += f.available
        }
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(section.name).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.pnInk)
                Meta(figures: total)
            }
            Spacer()
            Text(formatCurrency(total.available))
                .font(.system(size: 14, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(Color.pnInkMuted)
                .padding(.horizontal, 8)
        }
        .listRowBackground(Color.pnSubtle)
    }
}

private struct EnvelopeRow: View {
    let name: String
    let figures: LedgerModel.Figures

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(name).font(.pnBody).foregroundStyle(Color.pnInk).lineLimit(1)
                Meta(figures: figures)
            }
            Spacer()
            AvailableChip(cents: figures.available)
        }
        .listRowBackground(Color.pnSurface)
    }
}

/// Assigned and activity, under a name.
private struct Meta: View {
    let figures: LedgerModel.Figures

    var body: some View {
        HStack(spacing: 4) {
            Text("Assigned").foregroundStyle(Color.pnInkMuted)
            Amount(cents: figures.assigned)
            Text("·").foregroundStyle(Color.pnInkFaint)
            Text("Activity").foregroundStyle(Color.pnInkMuted)
            Amount(cents: figures.activity)
        }
        .font(.pnMeta)
        .lineLimit(1)
    }
}
