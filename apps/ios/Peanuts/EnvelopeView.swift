import PeanutsCore
import SwiftUI

/// An envelope in a month: what it was assigned, its activity and what's left, then the entries that make up the activity.
struct EnvelopeView: View {
    @Environment(Peanuts.self) private var peanuts
    let space: String
    let envelope: String
    let month: Int

    var body: some View {
        let model = peanuts.model(space)
        let e = model?.envelope(envelope)
        List {
            if let model, e != nil {
                let f = model.figures(month: month)[envelope] ?? .init()
                let rows = model.activity(envelope: envelope, month: month)
                Section {
                    figure("Assigned") { Amount(cents: f.assigned) }
                    figure("Activity") { Amount(cents: f.activity, inflow: true) }
                    figure("Available") { AvailableChip(cents: f.available) }
                }
                Section {
                    ForEach(rows) { EntryRow(row: $0, detail: $0.account, dated: true) }
                    if rows.isEmpty {
                        Text("Nothing this month.")
                            .font(.pnBody)
                            .foregroundStyle(Color.pnInkMuted)
                            .listRowInsets(.horizontal, ListInset.horizontal)
                    }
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
        .refreshable { await peanuts.sync() }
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
}
