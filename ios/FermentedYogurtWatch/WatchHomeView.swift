import Foundation
import SwiftUI

/// The one screen of the Watch app: record, see how long it has been running, and what is still waiting for the
/// iPhone.
///
/// The circle is the button: a tap starts the recording and the circle becomes a timer ring, a press and hold stops
/// it. Holding is a deliberate act, so a recording does not stop by accident.
struct WatchHomeView: View {
    @Environment(WatchRecorder.self) private var recorder
    /// when the finger went down, to tell a tap from a hold
    @State private var touchStart: Date?

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                RecordRing(recorder: recorder)
                    .contentShape(Circle())
                    .gesture(
                        DragGesture(minimumDistance: 0)
                            .onChanged { value in
                                if touchStart == nil { touchStart = value.time }
                            }
                            .onEnded { value in
                                let held = value.time.timeIntervalSince(touchStart ?? value.time)
                                touchStart = nil
                                if recorder.isRecording {
                                    if held >= 0.6 { recorder.stop() }
                                } else {
                                    recorder.start()
                                }
                            },
                    )

                Text(recorder.isRecording ? "Hold to stop" : "Tap to record")
                    .font(.caption2)
                    .foregroundStyle(.secondary)

                if recorder.isRecording {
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

/// The circle of the Watch app: a mic when nothing happens, a ring that fills as the recording goes on.
struct RecordRing: View {
    let recorder: WatchRecorder

    var body: some View {
        ZStack {
            Circle()
                .stroke(Color.gray.opacity(0.25), lineWidth: 7)
            if recorder.isRecording {
                Circle()
                    .trim(from: 0, to: progress)
                    .stroke(Color.red, style: StrokeStyle(lineWidth: 7, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .animation(.linear(duration: 0.2), value: progress)
            }
            VStack(spacing: 1) {
                Image(systemName: recorder.isRecording ? "stop.fill" : "mic.fill")
                    .font(.title3)
                    .foregroundStyle(recorder.isRecording ? Color.red : Color.accentColor)
                if recorder.isRecording {
                    Text(elapsed)
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                        .foregroundStyle(.red)
                }
            }
        }
        .frame(width: 88, height: 88)
    }

    /// the ring fills over a minute and starts again: it shows that the recording goes on without counting up
    private var progress: Double {
        let seconds = recorder.elapsed.truncatingRemainder(dividingBy: 60)
        return max(0.02, min(1, seconds / 60))
    }

    private var elapsed: String {
        let total = Int(recorder.elapsed)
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
