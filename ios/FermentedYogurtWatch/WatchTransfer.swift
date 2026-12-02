import Foundation
import WatchConnectivity

/// Hands the recordings to the iPhone.
///
/// The order of a file and a message is not guaranteed, so the metadata travels with the file: the name carries
/// the id, and a small message with the same id goes next to it. The iPhone matches the two by id and files the
/// recording when both have arrived.
final class WatchTransfer: NSObject, WCSessionDelegate, @unchecked Sendable {
    static let shared = WatchTransfer()

    private let session = WCSession.default

    private override init() {
        super.init()
    }

    /// Starts listening. A recording can only be sent while the session is activated.
    func activate() {
        guard WCSession.isSupported() else { return }
        session.delegate = self
        session.activate()
    }

    func send(_ recording: WatchRecording) {
        guard WCSession.isSupported() else { return }
        session.transferFile(recording.url, metadata: nil)
        session.transferUserInfo([
            "id": recording.id,
            "startedAt": recording.startedAt.timeIntervalSince1970,
            "duration": recording.duration,
        ])
    }

    // MARK: - WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {}

    func session(_ session: WCSession, didReceive file: URL) {}

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {}
}
