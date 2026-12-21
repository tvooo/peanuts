/// Cents as apps/web/src/utils/formatting.ts formats them: `-1.234,50 €`.
public func formatCurrency(_ cents: Int) -> String {
    let abs = cents.magnitude
    var euros = String(abs / 100)
    var grouped = ""
    while euros.count > 3 {
        grouped = "." + euros.suffix(3) + grouped
        euros.removeLast(3)
    }
    let c = abs % 100
    return "\(cents < 0 ? "-" : "")\(euros)\(grouped),\(c < 10 ? "0" : "")\(c) €"
}
