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
    static let pnNegative = Color(hex: 0xD9473F)
    static let pnNegativeInk = Color(hex: 0x9B2620)
    static let pnIssueFill = Color(hex: 0xFCEBCB)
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
