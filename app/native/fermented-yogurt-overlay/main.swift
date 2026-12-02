// Fermented Yogurt's recording pill on macOS, drawn by the system instead of a browser window.
//
// The app used to put a small transparent Chromium window on the screen for this, which meant a browser engine
// had to be alive the whole time a meeting ran. This program draws the same pill with AppKit: nothing to start,
// nothing to keep warm, and no pixels burned while nothing is being said.
//
// It reads one JSON line at a time on stdin and writes one JSON line when the pill is used:
//   {"t":"bars","values":[0.1,0.5,0.2,0.4,0.1]}  the five bars, each 0…1
//   {"t":"time","text":"12:34"}                   the readout
//   {"t":"expanded","value":true}                 the wide pill with the readout and the microphone button
//   {"t":"show"} / {"t":"hide"} / {"t":"quit"}
// and it writes:
//   {"t":"open"}    the pill was clicked: open the meeting
//   {"t":"stop"}    the microphone button was pressed: stop the recording
import AppKit
import Foundation

// The mark: the same path as MARK in app/src/shared/logo.ts. app/test/logoSync.test.ts keeps the two the same.
let MARK = "M61 170 C67 151 69 139 81 135 C93 130 103 138 106 149 C110 161 108 181 110 197 C111 208 116 215 122 212 C132 208 136 194 136 178 C136 150 133 126 135 101 C137 73 148 55 167 51 C184 47 199 56 205 71 C212 89 207 115 206 140 C204 162 205 180 215 188 C227 197 235 181 237 158 C240 130 235 102 237 73 C238 48 241 25 255 11 C271 -5 295 -3 311 14 C325 29 319 55 314 79 C308 105 302 126 303 151 C304 173 309 187 322 190 C340 194 350 177 358 151 C365 129 371 115 387 113 C403 110 415 124 415 142 C415 181 397 211 373 228 C354 242 329 246 307 235 C291 229 284 215 278 206 C273 199 268 200 264 205 C254 218 255 241 249 268 C244 297 229 324 205 325 C190 326 177 316 172 300 C166 282 170 254 169 231 C169 215 165 208 160 208 C150 208 144 224 135 240 C126 258 119 270 106 274 C92 280 73 272 64 260 C47 238 50 199 61 170 Z"

// MARK_FIT in app/src/shared/logo.ts: the mark fits the 100×100 canvas of the app icon.
let MARK_SCALE = 0.248412534435262
let MARK_DX = -7.91745179063361
let MARK_DY = 9.81221083550003

let PILL_BACKGROUND = NSColor(srgbRed: 0x23 / 255.0, green: 0x23 / 255.0, blue: 0x26 / 255.0, alpha: 1)
let PILL_INK = NSColor(srgbRed: 0xF7 / 255.0, green: 0xF7 / 255.0, blue: 0xFA / 255.0, alpha: 1)
let PILL_LINE = NSColor(srgbRed: 0x48 / 255.0, green: 0x48 / 255.0, blue: 0x4D / 255.0, alpha: 1)
let PILL_ACCENT = NSColor(srgbRed: 0xB7 / 255.0, green: 0x80 / 255.0, blue: 0xFF / 255.0, alpha: 1)

/// The compact pill is 79×42 (the size the app's own window used), the wide one grows with the readout.
let COMPACT = NSSize(width: 79, height: 42)
let WIDE = NSSize(width: 150, height: 42)

func out(_ v: Any) {
  FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: v, options: [.sortedKeys]))
  print()
}

/// The mark as a shape, already fitted into the 100×100 canvas.
func markShape() -> NSBezierPath {
  let path = NSBezierPath()
  let tokens = MARK.split(whereSeparator: { $0 == " " || $0 == "\n" }).map(String.init)
  var i = 0
  /// SVG's y points down, the canvas flips it back.
  func point(_ x: Double, _ y: Double) -> NSPoint {
    NSPoint(x: MARK_DX + MARK_SCALE * x, y: 100 - (MARK_DY + MARK_SCALE * y))
  }
  while i < tokens.count {
    switch tokens[i] {
    case "M":
      guard i + 2 < tokens.count, let x = Double(tokens[i + 1]), let y = Double(tokens[i + 2]) else { break }
      path.move(to: point(x, y))
      i += 3
    case "C":
      guard i + 6 < tokens.count,
            let x1 = Double(tokens[i + 1]), let y1 = Double(tokens[i + 2]),
            let x2 = Double(tokens[i + 3]), let y2 = Double(tokens[i + 4]),
            let x3 = Double(tokens[i + 5]), let y3 = Double(tokens[i + 6]) else { break }
      path.curve(to: point(x3, y3), controlPoint1: point(x1, y1), controlPoint2: point(x2, y2))
      i += 7
    default:
      i += 1
    }
  }
  return path
}

final class PillView: NSView {
  /// where the bars want to be, and where they are now
  var target: [CGFloat] = [0, 0, 0, 0, 0]
  var shown: [CGFloat] = [0, 0, 0, 0, 0]
  var time = ""
  var expanded = false
  var onOpen: () -> Void = {}
  var onStop: () -> Void = {}

  private let mark = markShape()
  private let barWidth: CGFloat = 1.75
  private let barHeight: CGFloat = 16
  private let barGap: CGFloat = (15 - 1.75) / 4

  override var isFlipped: Bool { false }

  override func draw(_ dirtyRect: NSRect) {
    let radius: CGFloat = expanded ? 16 : 10
    let box = NSRect(x: 0.5, y: 0.5, width: bounds.width - 1, height: bounds.height - 1)
    let shape = NSBezierPath(roundedRect: box, xRadius: radius, yRadius: radius)
    PILL_BACKGROUND.setFill()
    shape.fill()
    PILL_LINE.setStroke()
    shape.lineWidth = 1
    shape.stroke()

    // the mark, 24 points tall, at the left
    let markSize: CGFloat = 24
    var scale = AffineTransform()
    scale.scale(markSize / 100)
    let scaled = mark.copy() as! NSBezierPath
    scaled.transform(using: scale)
    var move = AffineTransform()
    move.translate(x: 12 - 0.5, y: (bounds.height - markSize) / 2)
    scaled.transform(using: move)
    // the mark has holes: it is filled with the even-odd rule, like the icon
    if let context = NSGraphicsContext.current?.cgContext {
      PILL_INK.setFill()
      context.addPath(scaled.cgPath)
      context.fillPath(using: .evenOdd)
    }

    // the five bars
    let barsX: CGFloat = 12 + markSize + 12
    for (index, value) in shown.enumerated() {
      let height = max(3, 3 + value * (barHeight - 3))
      let rect = NSRect(x: barsX + CGFloat(index) * (barWidth + barGap), y: (bounds.height - height) / 2, width: barWidth, height: height)
      let bar = NSBezierPath(roundedRect: rect, xRadius: barWidth / 2, yRadius: barWidth / 2)
      PILL_ACCENT.withAlphaComponent(0.9).setFill()
      bar.fill()
    }

    // the readout and the microphone button, only in the wide pill
    if expanded {
      let text = time as NSString
      let attributes: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedDigitSystemFont(ofSize: 10, weight: .medium),
        .foregroundColor: PILL_INK.withAlphaComponent(0.8),
      ]
      let size = text.size(withAttributes: attributes)
      text.draw(at: NSPoint(x: barsX + 5 * (barWidth + barGap) + 12, y: (bounds.height - size.height) / 2), withAttributes: attributes)

      let button = NSRect(x: bounds.width - 9 - 28, y: (bounds.height - 28) / 2, width: 28, height: 28)
      let glyph = NSBezierPath(roundedRect: button, xRadius: 5, yRadius: 5)
      PILL_INK.withAlphaComponent(0.08).setFill()
      glyph.fill()
      let mic = NSBezierPath(roundedRect: NSRect(x: button.midX - 3, y: button.midY - 1, width: 6, height: 9), xRadius: 3, yRadius: 3)
      PILL_INK.setFill()
      mic.fill()
    }
  }

  override func mouseUp(with event: NSEvent) {
    let point = convert(event.locationInWindow, from: nil)
    if expanded, point.x > bounds.width - 9 - 28 {
      onStop()
      return
    }
    onOpen()
  }

  /// one step towards the target; the screen is only redrawn when something moves
  func ease() -> Bool {
    var moving = false
    for index in shown.indices {
      let difference = target[index] - shown[index]
      if abs(difference) < 0.01 {
        shown[index] = target[index]
      } else {
        shown[index] += difference * 0.35
        moving = true
      }
    }
    return moving
  }
}

/// The panel the pill lives in.
final class Overlay {
  let panel: NSPanel
  let view: PillView
  private var timer: Timer?
  private var visible = true

  init() {
    view = PillView(frame: NSRect(origin: .zero, size: COMPACT))
    panel = NSPanel(contentRect: NSRect(origin: .zero, size: COMPACT), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.level = .statusBar
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
    panel.isMovableByWindowBackground = true
    panel.contentView = view
    view.onOpen = { out(["t": "open"]) }
    view.onStop = { out(["t": "stop"]) }
    place()
    panel.orderFrontRegardless()
  }

  /// the same place the app's window used: the right of the screen, a little below the middle
  func place() {
    guard let screen = NSScreen.main else { return }
    let area = screen.visibleFrame
    let size = panel.frame.size
    panel.setFrameOrigin(NSPoint(x: area.maxX - size.width - 12, y: area.minY + (area.height * 0.38).rounded() - size.height / 2))
  }

  func resize() {
    let size = view.expanded ? WIDE : COMPACT
    guard panel.frame.size != size else { return }
    panel.setContentSize(size)
    place()
  }

  func start() {
    // 60 frames a second, but nothing is drawn while the bars stand still: an idle pill costs nothing
    timer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
      guard let self else { return }
      if self.view.ease() { self.view.needsDisplay = true }
    }
    RunLoop.main.add(timer!, forMode: .common)
  }

  func setVisible(_ on: Bool) {
    guard on != visible else { return }
    visible = on
    if on { panel.orderFrontRegardless() } else { panel.orderOut(nil) }
  }

  func apply(_ message: [String: Any]) {
    switch message["t"] as? String {
    case "bars":
      guard let values = message["values"] as? [Double] else { return }
      for index in 0..<min(values.count, 5) { view.target[index] = CGFloat(values[index]) }
    case "time":
      view.time = (message["text"] as? String) ?? ""
      view.needsDisplay = true
    case "expanded":
      view.expanded = (message["value"] as? Bool) ?? false
      resize()
      view.needsDisplay = true
    case "show":
      setVisible(true)
    case "hide":
      setVisible(false)
    case "quit":
      NSApp.terminate(nil)
    default:
      break
    }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)

let overlay = Overlay()
overlay.start()

// the app writes one JSON line at a time
var buffer = Data()
FileHandle.standardInput.readabilityHandler = { handle in
  let data = handle.availableData
  if data.isEmpty {
    handle.readabilityHandler = nil
    DispatchQueue.main.async { NSApp.terminate(nil) }
    return
  }
  buffer.append(data)
  while let index = buffer.firstIndex(of: 0x0A) {
    let line = buffer.subdata(in: buffer.startIndex..<index)
    buffer.removeSubrange(buffer.startIndex...index)
    if let message = try? JSONSerialization.jsonObject(with: line) as? [String: Any] {
      DispatchQueue.main.async { overlay.apply(message) }
    }
  }
}

app.run()
