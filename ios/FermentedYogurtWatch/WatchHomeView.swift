import Foundation
import SwiftUI

/// The one screen of the Watch app: record, see how long it has been running, and what is still waiting for the
/// iPhone.
struct WatchHomeView: View {
    @Environment(WatchRecorder.self) private var recorder

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                Button {
                    if recorder.isRecording { recorder.stop() } else { recorder.start() }
                } label: {
                    ZStack {
                        Circle()
                            .fill(recorder.isRecording ? Color.red : Color.accentColor)
                            .frame(width: 72, height: 72)
                        Image(systemName: recorder.isRecording ? "stop.fill" : "mic.fill")
                            .font(.title2)
                            .foregroundStyle(.white)
                    }
                }
                .buttonStyle(.plain)

                if recorder.isRecording {
                    Text(elapsed(recorder.elapsed))
                        .font(.system(.title3, design: .monospaced))
                        .foregroundStyle(.secondary)
                    LevelBar(level: recorder.level)
                }

                if !recorder.pending.isEmpty {
                    Divider()
                    Text("Waiting for the phone")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    ForEach(recorder.pending) { recording in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(elapsed(recording.duration))
                                .font(.system(.body, design: .monospaced))
                            Text(recording.startedAt.formatted(date: .abbreviated, time: .shortened))
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
            .padding()
        }
    }

    private func elapsed(_ seconds: TimeInterval) -> String {
        let total = Int(seconds)
        return String(format: "%02d:%02d", total / 60, total % 60)
    }
}

/// The loudness of the room, the same shape the desktop pill shows.
struct LevelBar: View {
    let level: Double

    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<5, id: \.self) { index in
                Capsule()
                    .fill(index < Int(level * 5) ? Color.accentColor : Color.gray.opacity(0.25))
                    .frame(width: 4, height: 10 + CGFloat(index) * 4)
            }
        }
        .frame(height: 30)
    }
}
