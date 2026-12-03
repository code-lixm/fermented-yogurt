import AVFoundation
import Foundation

/// One recording made on the Watch.
struct WatchRecording: Identifiable, Codable, Sendable {
    /// the id the file name carries and the message repeats
    let id: String
    let startedAt: Date
    let duration: TimeInterval
    /// the file on the Watch, until the iPhone has it
    var url: URL
}

/// Records with the Watch microphone.
///
/// The file is AAC in an .m4a at 16 kHz mono, the same shape the iPhone records, so the phone needs no new
/// format support. watchOS suspends an app that is not in the foreground: a recording stops when the app is
/// suspended, so a long meeting needs the Watch app on screen.
@MainActor
@Observable
final class WatchRecorder {
    private(set) var isRecording = false
    private(set) var elapsed: TimeInterval = 0
    /// 0...1, the loudness of the room
    private(set) var level: Double = 0
    /// the recordings that are still on the Watch, waiting for the iPhone
    private(set) var pending: [WatchRecording] = []

    private var recorder: AVAudioRecorder?
    private var ticker: Timer?
    private var startedAt: Date?
    private var currentFile: URL?

    /// where the recordings are kept until they are handed over
    var folder: URL {
        let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appending(path: "Recordings", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    func start() {
        guard !isRecording else { return }
        let id = UUID().uuidString.lowercased()
        let started = Date()
        let url = folder.appending(path: "\(id)-\(Int(started.timeIntervalSince1970)).m4a")
        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 16_000,
            AVNumberOfChannelsKey: 1,
            AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
        ]
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .default)
            try session.setActive(true)
            let recorder = try AVAudioRecorder(url: url, settings: settings)
            recorder.isMeteringEnabled = true
            guard recorder.record() else { return }
            self.recorder = recorder
            self.startedAt = started
            self.currentFile = url
            elapsed = 0
            level = 0
            isRecording = true
            // the complication shows the timer ring: it lives in its own process
            WatchRecordingState.write(isRecording: true, startedAt: started)
            ticker = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
                Task { @MainActor in self?.tick() }
            }
        } catch {
            recorder = nil
            currentFile = nil
            isRecording = false
        }
    }

    func stop() {
        guard isRecording else { return }
        ticker?.invalidate()
        ticker = nil
        recorder?.stop()
        recorder = nil
        isRecording = false
        level = 0
        WatchRecordingState.write(isRecording: false, startedAt: nil)
        guard let startedAt, let currentFile else { return }
        let recording = WatchRecording(id: currentFile.deletingPathExtension().lastPathComponent, startedAt: startedAt, duration: elapsed, url: currentFile)
        pending.append(recording)
        WatchTransfer.shared.send(recording)
        self.startedAt = nil
        self.currentFile = nil
    }

    private func tick() {
        guard let recorder else { return }
        recorder.updateMeters()
        let power = Double(recorder.averagePower(forChannel: 0))
        // -50 dB is quiet, 0 dB is loud
        level = max(0, min(1, (power + 50) / 50))
        if let startedAt { elapsed = Date().timeIntervalSince(startedAt) }
    }
}
