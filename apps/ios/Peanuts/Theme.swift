import PeanutsCore
import SwiftUI

// Light only, after docs/design-system.md.
extension Color {
    static let pnGround = Color(hex: 0xF7F6F2)
    static let pnSurface = Color(hex: 0xFFFFFF)
    static let pnSubtle = Color(hex: 0xF3F1EC)
    static let pnLine = Color(hex: 0xE7E5DF)
    static let pnLineStrong = Color(hex: 0xD9D6CE)

    static let pnInk = Color(hex: 0x23262B)
    static let pnInkMuted = Color(hex: 0x676C73)
    static let pnInkFaint = Color(hex: 0xA3A7AD)

    static let pnSelection = Color(hex: 0x3E78D6)
    static let pnSelectionFill = Color(hex: 0xE1EBFB)
    static let pnSelectionInk = Color(hex: 0x1D4E9E)
    static let pnPositiveFill = Color(hex: 0xD5F2E1)
    static let pnPositive = Color(hex: 0x2F9E66)
    static let pnPositiveInk = Color(hex: 0x16603C)
    static let pnNegativeFill = Color(hex: 0xFBDADA)
    static let pnNegative = Color(hex: 0xD9473F)
    static let pnNegativeInk = Color(hex: 0x9B2620)
    static let pnIssueFill = Color(hex: 0xFCEBCB)
    static let pnIssue = Color(hex: 0xE89B1C)
    static let pnIssueInk = Color(hex: 0x8A5300)

    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

extension Font {
    static let pnPageTitle = Font.system(size: 28, weight: .bold)
    static let pnSection = Font.system(size: 18, weight: .semibold)
    static let pnBody = Font.system(size: 15)
    static let pnLabel = Font.system(size: 12, weight: .semibold)
    static let pnMeta = Font.system(size: 13)
}

extension EnvironmentValues {
    /// Blurs amounts, for when someone can see the screen. Kept on this iPhone.
    @Entry var hidesAmounts = false
}

extension View {
    /// Blurred while amounts are hidden; the radius suits the text's size.
    func blurredWhenHidden(radius: CGFloat = 5) -> some View { modifier(HiddenAmount(radius: radius)) }
}

private struct HiddenAmount: ViewModifier {
    let radius: CGFloat
    @Environment(\.hidesAmounts) private var hidden

    func body(content: Content) -> some View {
        content.blur(radius: hidden ? radius : 0).animation(.snappy, value: hidden)
    }
}

/// An amount as the web formats it, in tabular figures. Zero is faint; `inflow` colours what comes in.
struct Amount: View {
    let cents: Int
    var inflow = false
    var faint = false

    var body: some View {
        Text(formatCurrency(cents))
            .monospacedDigit()
            .blurredWhenHidden()
            .foregroundStyle(faint || cents == 0 ? Color.pnInkFaint : inflow && cents > 0 ? Color.pnPositiveInk : Color.pnInk)
    }
}

/// An envelope's available amount: a pill, red when overspent.
struct AvailableChip: View {
    let cents: Int

    var body: some View {
        Text(formatCurrency(cents))
            .font(.system(size: 14, weight: .semibold))
            .monospacedDigit()
            .blurredWhenHidden()
            .foregroundStyle(cents < 0 ? Color.pnNegativeInk : cents == 0 ? Color.pnInkFaint : Color.pnInk)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(cents < 0 ? Color.pnNegativeFill : Color.pnSubtle, in: .capsule)
    }
}

private let monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/// A month index (year × 12 + month − 1) as the web shows it: `Dec 2026`.
func monthLabel(_ index: Int) -> String {
    let year = index >= 0 ? index / 12 : (index - 11) / 12
    return "\(monthNames[index - year * 12]) \(year)"
}

/// A plain date as the web shows it: `09.12.2026`.
func dateLabel(_ date: String?) -> String {
    guard let date else { return "No date" }
    let p = date.split(separator: "-")
    return "\(p[2]).\(p[1]).\(p[0])"
}

/// When something was made, from milliseconds since 1970, as the web shows it: `14 Dec`.
func madeLabel(_ created: Int) -> String {
    let c = Calendar.current.dateComponents([.month, .day], from: Date(timeIntervalSince1970: Double(created) / 1000))
    return "\(c.day!) \(monthNames[c.month! - 1])"
}

/// A goal's progress, from 0 to 1, as the web shows it: `42%`.
func percentLabel(_ fraction: Double) -> String {
    "\(Int((fraction * 100).rounded()))%"
}

private let weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

/// A plain date as a day's header: `Today`, `Yesterday`, `Mon 14 Dec`; with the year when it isn't today's.
func dayLabel(_ date: String?, today: String) -> String {
    guard let date else { return "No date" }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .gmt
    let day = { (s: String) in
        let p = s.split(separator: "-").map { Int($0)! }
        return calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2]))!
    }
    let d = day(date), t = day(today)
    if d == t { return "Today" }
    if calendar.date(byAdding: .day, value: 1, to: d) == t { return "Yesterday" }
    let c = calendar.dateComponents([.year, .month, .day, .weekday], from: d)
    let year = c.year == calendar.component(.year, from: t) ? "" : " \(c.year!)"
    return "\(weekdayNames[c.weekday! - 1]) \(c.day!) \(monthNames[c.month! - 1])\(year)"
}

/// A list section's header on a full-width band; in a plain list it stays at the top while its rows scroll by.
struct SectionBand<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        HStack(spacing: 6) { content }
            .padding(.horizontal, ListInset.horizontal)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.pnSubtle)
            .textCase(nil)
            .listRowInsets(.all, 0)
    }
}

/// A section header that hides or shows its rows.
struct CollapsibleHeader<Trailing: View>: View {
    let title: String
    let collapsed: Bool
    let toggle: () -> Void
    @ViewBuilder var trailing: Trailing

    init(_ title: String, collapsed: Bool, toggle: @escaping () -> Void, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.collapsed = collapsed
        self.toggle = toggle
        self.trailing = trailing()
    }

    var body: some View {
        Button { withAnimation(.snappy) { toggle() } } label: {
            SectionBand {
                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Color.pnInkMuted)
                    .rotationEffect(.degrees(collapsed ? 0 : 90))
                Text(title).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.pnInk).lineLimit(1)
                Spacer()
                trailing
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .listRowInsets(.all, 0)
        .accessibilityAddTraits(.isHeader)
        .accessibilityValue(collapsed ? "Collapsed" : "Expanded")
    }
}

/// The horizontal inset of plain lists' rows, so they line up with section bands.
enum ListInset {
    static let horizontal: CGFloat = 20
}

/// A section label: small, uppercase and muted.
struct Label12: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text.uppercased()).font(.pnLabel).tracking(0.6).foregroundStyle(Color.pnInkMuted)
    }
}

/// A white card with a hairline border.
struct Card<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12) { content }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.pnSurface, in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color.pnLine))
    }
}

/// The main action of a screen.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 16, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 48)
            .foregroundStyle(.white)
            .background(Color.pnSelection.opacity(isEnabled ? (configuration.isPressed ? 0.8 : 1) : 0.4), in: .rect(cornerRadius: 10))
    }
}

/// A secondary action.
struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 16, weight: .medium))
            .frame(maxWidth: .infinity, minHeight: 48)
            .foregroundStyle(Color.pnInk)
            .background(Color.pnSurface.opacity(configuration.isPressed ? 0.6 : 1), in: .rect(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.pnLineStrong))
    }
}
