import AppKit
import Darwin
import CoreGraphics
import Foundation

struct Report: Codable {
    var format = "proper-mac-days-v1"
    var days: [String: [String]] = [:]
}

let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let catalog = try JSONDecoder().decode([String: String].self,
    from: Data(contentsOf: folder.appendingPathComponent("bundles.json")))
let directory = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Application Support/Proper Respect", isDirectory: true)
let output = directory.appendingPathComponent("Mac days.json")
let formatter = ISO8601DateFormatter()
formatter.formatOptions = [.withFullDate]
formatter.timeZone = TimeZone(secondsFromGMT: 0)

func record(_ now: Date, _ app: String?, _ previous: Report) -> Report {
    let today = formatter.string(from: now)
    let start = formatter.string(from: now.addingTimeInterval(-29 * 86400))
    var report = Report()
    for id in Set(catalog.values) {
        var days = Set((previous.days[id] ?? []).filter { day in
            guard day >= start, day <= today, let date = formatter.date(from: day) else { return false }
            return formatter.string(from: date) == day
        })
        if app == id { days.insert(today) }
        if !days.isEmpty { report.days[id] = days.sorted() }
    }
    return report
}

// Atomic report replacement changes its inode, so lock a stable sibling.
func claimCollector(in folder: URL) -> Int32 {
    let path = folder.appendingPathComponent(".collector.lock").path
    return open(path, O_CREAT | O_RDWR | O_EXLOCK | O_NONBLOCK | O_NOFOLLOW, mode_t(0o600))
}

if CommandLine.arguments.contains("--test") {
    let scratch = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: false)
    let lock = claimCollector(in: scratch)
    precondition(lock >= 0 && claimCollector(in: scratch) == -1)
    close(lock)
    let restart = claimCollector(in: scratch)
    precondition(restart >= 0)
    close(restart)
    try FileManager.default.removeItem(at: scratch)
    let now = Date(timeIntervalSince1970: 1801396800)
    let first = record(now, "slack", Report())
    precondition(record(now, "slack", first).days["slack"]?.count == 1)
    precondition(record(now.addingTimeInterval(30 * 86400), nil, first).days.isEmpty)
    print("Mac daily summary checks passed.")
    exit(0)
}

print("Check the frontmost app once a minute while active. Only supported tools and UTC days are saved locally.")
print("Supported: " + Set(catalog.values).sorted().joined(separator: ", "))
print("Type START to begin. Press Control-C to stop. No background installation.")
guard readLine() == "START" else { exit(0) }
umask(0o077)
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
    attributes: [.posixPermissions: 0o700])
let collector = claimCollector(in: directory)
guard collector >= 0 else {
    print("Cannot lock the report. Stop any other running companion and try again.")
    exit(1)
}
var report = Report()
if FileManager.default.fileExists(atPath: output.path) {
    report = try JSONDecoder().decode(Report.self, from: Data(contentsOf: output))
    guard report.format == "proper-mac-days-v1" else { exit(1) }
}
print("Load Mac days.json from ~/Library/Application Support/Proper Respect in the extension.")
while true {
    try autoreleasepool {
        let interactions: [CGEventType] = [.keyDown, .mouseMoved, .leftMouseDown, .scrollWheel]
        let idle = interactions.map {
            CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0)
        }.min() ?? .infinity
        let active = idle < 60 ? NSWorkspace.shared.frontmostApplication?.bundleIdentifier : nil
        let next = record(Date(), active.flatMap { catalog[$0] }, report)
        if next.days != report.days || !FileManager.default.fileExists(atPath: output.path) {
            try JSONEncoder().encode(next).write(to: output, options: .atomic)
            report = next
        }
    }
    RunLoop.current.run(until: Date().addingTimeInterval(60))
}
