import Foundation

/// What showing occurrences needs of repeats, as apps/web/src/models/repeats.ts (docs/sync.md §9.5). Nothing is generated.
struct Rule: Sendable, Equatable {
    enum Unit: String, Sendable { case day, week, month, year }

    var every: Int
    var unit: Unit
    /// Monday = 1; for weeks.
    var weekdays: [Int]?
    /// Day of the month, clamped to its last day; nil is the day of `start`.
    var day: Int?
    var start: String
    var end: String?

    /// A rule from a cell value; nil if it has the wrong shape.
    init?(_ v: JSON?) {
        guard let v, v.isObject, let every = v["every"]?.safeInteger, every >= 1,
              let unit = v["unit"]?.string.flatMap(Unit.init(rawValue:)),
              let start = PlainDate.date(v["start"]) else { return nil }
        guard let endValue = v["end"], endValue.isNull || PlainDate.date(endValue) != nil else { return nil }
        guard let dayValue = v["day"] else { return nil }
        var day: Int?
        if !dayValue.isNull {
            guard let d = dayValue.safeInteger, (1...31).contains(d) else { return nil }
            day = Int(d)
        }
        var weekdays: [Int]?
        if case .array(let items)? = v["weekdays"], !items.isEmpty {
            let days = items.compactMap { $0.safeInteger.map(Int.init) }
            if days.count == items.count, days.allSatisfy((1...7).contains), zip(days, days.dropFirst()).allSatisfy({ $0 < $1 }) {
                weekdays = days
            }
        }
        if unit == .week && weekdays == nil { return nil }
        self.every = Int(every)
        self.unit = unit
        self.weekdays = weekdays
        self.day = day
        self.start = start
        self.end = endValue.string
    }

    /// The rule's first date on or after `from` (days since 1970-01-01), if any.
    private func first(from: Int) -> Int? {
        let start = PlainDate.day(self.start)
        let end = self.end.map(PlainDate.day) ?? Int.max
        let low = max(from, start)
        switch unit {
        case .day:
            let d = start + (low - start + every - 1) / every * every
            return d <= end ? d : nil
        case .week:
            let weekdays = self.weekdays ?? []
            let monday = start - (PlainDate.weekday(start) - 1)
            var w = (low - monday) / 7 / every * every
            while true {
                for weekday in weekdays {
                    let d = monday + w * 7 + weekday - 1
                    if d > end { return nil }
                    if d >= low { return d }
                }
                w += every
            }
        case .month, .year:
            let (y, m, d) = PlainDate.parts(self.start)
            let first = y * 12 + m - 1
            let step = unit == .year ? every * 12 : every
            let (ly, lm, _) = PlainDate.parts(PlainDate.string(low))
            var k = max(0, (ly * 12 + lm - 1 - first) / step)
            while true {
                let date = PlainDate.day(inMonth: first + k * step, day: day ?? d)
                if date > end { return nil }
                if date >= low { return date }
                k += 1
            }
        }
    }

    func isDate(_ date: String) -> Bool {
        first(from: PlainDate.day(date)).map(PlainDate.string) == date
    }
}

/// A transaction generated for, or converted into, a date of a template.
struct Occurrence: Sendable {
    var id: String
    var occurrence: String
    var date: String?
    var touched: Bool
}

/// Showing rule 1: an untouched occurrence generated under an older rule.
func isStale(_ rule: Rule, _ o: Occurrence) -> Bool {
    !o.touched && o.occurrence >= rule.start && !rule.isDate(o.occurrence)
}

/// Live occurrences of a template that are shown nowhere and counted nowhere.
func hiddenOccurrences(_ rule: Rule, _ occurrences: [Occurrence], today: String) -> Set<String> {
    var hidden: Set<String> = []
    var upcoming: [Occurrence] = []
    for o in occurrences {
        if isStale(rule, o) {
            hidden.insert(o.id)
        } else if let date = o.date, date > today {
            upcoming.append(o)
        }
    }
    let earlier = { (a: Occurrence, b: Occurrence) in a.occurrence < b.occurrence || (a.occurrence == b.occurrence && a.id < b.id) }
    for (i, o) in upcoming.enumerated() where !o.touched {
        if upcoming.indices.contains(where: { $0 != i && (upcoming[$0].touched || earlier(upcoming[$0], o)) }) { hidden.insert(o.id) }
    }
    return hidden
}

/// Plain dates (`2026-12-09`) and months (`2026-12`), read as apps/web/src/models/fields.ts reads them.
enum PlainDate {
    /// Today in this device's time zone.
    static func today(_ now: Date = Date()) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let c = calendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }

    /// A valid plain date; JS reads years below 100 as 19xx, so those never are.
    static func date(_ v: JSON?) -> String? {
        guard let s = v?.string, s.utf8.count == 10 else { return nil }
        let u = Array(s.utf8)
        guard u[4] == 0x2D, u[7] == 0x2D, [0, 1, 2, 3, 5, 6, 8, 9].allSatisfy({ (0x30...0x39).contains(u[$0]) }) else { return nil }
        let (y, m, d) = parts(s)
        guard y >= 100, (1...12).contains(m), d >= 1, d <= daysIn(y, m) else { return nil }
        return s
    }

    /// The month index (year × 12 + month − 1) of a valid month; years below 100 as JS reads them.
    static func month(_ v: JSON?) -> Int? {
        guard let s = v?.string, s.utf8.count == 7 else { return nil }
        let u = Array(s.utf8)
        guard u[4] == 0x2D, [0, 1, 2, 3, 5, 6].allSatisfy({ (0x30...0x39).contains(u[$0]) }) else { return nil }
        var y = Int(s.prefix(4))!
        let m = Int(s.suffix(2))!
        guard (1...12).contains(m) else { return nil }
        if y < 100 { y += 1900 }
        return y * 12 + m - 1
    }

    static func parts(_ s: String) -> (Int, Int, Int) {
        let p = s.split(separator: "-").map { Int($0)! }
        return (p[0], p[1], p.count > 2 ? p[2] : 1)
    }

    /// The month index of a valid plain date.
    static func monthIndex(_ date: String) -> Int {
        let (y, m, _) = parts(date)
        return y * 12 + m - 1
    }

    static func monthString(_ index: Int) -> String {
        let y = index >= 0 ? index / 12 : (index - 11) / 12
        return String(format: "%04d-%02d", y, index - y * 12 + 1)
    }

    static func daysIn(_ y: Int, _ m: Int) -> Int {
        switch m {
        case 2: (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 ? 29 : 28
        case 4, 6, 9, 11: 30
        default: 31
        }
    }

    /// Days since 1970-01-01.
    static func day(_ date: String) -> Int {
        let (y, m, d) = parts(date)
        return civil(y, m, d)
    }

    static func day(inMonth index: Int, day: Int) -> Int {
        let y = index >= 0 ? index / 12 : (index - 11) / 12
        let m = index - y * 12 + 1
        return civil(y, m, min(day, daysIn(y, m)))
    }

    static func string(_ day: Int) -> String {
        // Howard Hinnant's civil_from_days
        let z = day + 719_468
        let era = (z >= 0 ? z : z - 146_096) / 146_097
        let doe = z - era * 146_097
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        let mp = (5 * doy + 2) / 153
        let d = doy - (153 * mp + 2) / 5 + 1
        let m = mp < 10 ? mp + 3 : mp - 9
        let y = yoe + era * 400 + (m <= 2 ? 1 : 0)
        return String(format: "%04d-%02d-%02d", y, m, d)
    }

    /// Monday = 1.
    static func weekday(_ day: Int) -> Int {
        ((day % 7 + 7 + 3) % 7) + 1
    }

    private static func civil(_ y0: Int, _ m: Int, _ d: Int) -> Int {
        let y = m <= 2 ? y0 - 1 : y0
        let era = (y >= 0 ? y : y - 399) / 400
        let yoe = y - era * 400
        let doy = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + d - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }
}

extension JSON {
    var isNull: Bool { if case .null = self { true } else { false } }
}
