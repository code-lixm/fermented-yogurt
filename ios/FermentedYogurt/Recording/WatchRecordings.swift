import Foundation
import Observation
import WatchConnectivity

/// The recordings the Apple Watch sent to this iPhone.
///
/// The watch records and sends the file; the phone files it next to the meetings and shows it. Nothing is lost
/// when the phone is not reachable: the watch keeps the file until the phone takes it.
@MainActor @Observable
final class WatchRecordings {
    static let shared = WatchRecordings()

    struct Entry: Identifiable {
        let id: String
        let url: URL
        let duration: Double
        let receivedAt: Date
    }

    private(set) var entries: [Entry] = []

    /// The folder the recordings live in, inside the library.
    static func folder(in library: URL) -> URL { library.appending(path: "WatchRecordings", directoryHint: .isDirectory) }

    /// Takes the files the watch sent and puts them in the library.
    func ingest(into library: URL) {
        let folder = Self.folder(in: library)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for file in WatchIncoming.shared.pending() {
            let id = file.deletingPathExtension().lastPathComponent
            let destination = folder.appending(path: "\(id).m4a")
            try? FileManager.default.removeItem(at: destination)
            do {
                try FileManager.default.moveItem(at: file, to: destination)
            } catch {
                continue
            }
            entries.append(Entry(id: id, url: destination, duration: WatchIncoming.shared.duration(for: id), receivedAt: Date()))
        }
        entries.sort { $0.receivedAt > $1.receivedAt }
    }
}

/// The session with the watch: it takes the files the watch sends.
///
/// The watch sends the recording and, next to it, a little note with the id and how long it was.
final class WatchIncoming: NSObject, WCSessionDelegate, @unchecked Sendable {
    static let shared = WatchIncoming()
    private let lock = NSLock()
    private var durations: [String: Double] = [:]

    func activate() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
    }

    /// The files that arrived, waiting to be filed.
    func pending() -> [URL] {
        let folder = incomingFolder()
        let items = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return items.filter { $0.pathExtension == "m4a" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    func duration(for id: String) -> Double { lock.withLock { durations[id] ?? 0 } }

    private func incomingFolder() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL.cachesDirectory
        let folder = base.appending(path: "WatchIncoming", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    // MARK: WCSessionDelegate

    func session(_ session: WCSession, didReceive file: WCSessionFile) {
        let id = file.fileURL.deletingPathExtension().lastPathComponent
        let destination = incomingFolder().appending(path: "\(id).m4a")
        try? FileManager.default.removeItem(at: destination)
        do {
            try FileManager.default.copyItem(at: file.fileURL, to: destination)
        } catch {
            return
        }
    }

    func session(_ session: WCSession, didReceive userInfo: [String: Any]) {
        guard let id = userInfo["id"] as? String else { return }
        let duration = (userInfo["duration"] as? Double) ?? 0
        lock.withLock { durations[id] = duration }
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {}

    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionDidDeactivate(_ session: WCSession) { session.activate() }
}
