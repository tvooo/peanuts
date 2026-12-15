import PeanutsCore
import SwiftUI

/// A ledger: its budget by month, or its accounts. Read-only; updates as syncs arrive.
struct LedgerView: View {
    @Environment(Peanuts.self) private var peanuts
    let space: String
    @State private var page = Page.budget
    /// The month shown, as a month index; nil is today's.
    @State private var month: Int?

    enum Page { case budget, accounts }

    var body: some View {
        let model = peanuts.model(space)
        Group {
            if let model {
                TabView(selection: $page) {
                    Tab("Budget", systemImage: "wallet.bifold", value: Page.budget) {
                        BudgetView(model: model, month: $month)
                    }
                    Tab("Accounts", systemImage: "building.columns", value: Page.accounts) {
                        AccountsView(space: space, model: model)
                    }
                }
            } else {
                ContentUnavailableView("Can’t Read This Ledger", systemImage: "lock",
                                       description: Text("It may have been deleted, or this iPhone lost access."))
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if let model, model.schema > LedgerModel.schema {
                Text("A newer version of Peanuts changed this ledger. Update the app: until then, its figures may be wrong.")
                    .font(.pnMeta)
                    .foregroundStyle(Color.pnIssueInk)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(Color.pnIssueFill)
            }
        }
        .background(Color.pnSurface)
        .navigationTitle(model.map { $0.name.isEmpty ? "Untitled" : $0.name } ?? "Ledger")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await peanuts.sync() }
    }
}
