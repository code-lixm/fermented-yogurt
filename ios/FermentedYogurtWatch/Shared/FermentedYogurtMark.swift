import SwiftUI

/// The mark of Fermented Yogurt, the same path the app draws as an SVG and the native pill draws with AppKit.
///
/// The path is written twice on purpose (the app's `app/src/shared/logo.ts` and here), and a test holds the two
/// apart: `app/test/logoSync.test.ts`.
enum FermentedYogurtMark {
    /// the path, in the canvas the app icon uses
    static let path = "M61 170 C67 151 69 139 81 135 C93 130 103 138 106 149 C110 161 108 181 110 197 C111 208 116 215 122 212 C132 208 136 194 136 178 C136 150 133 126 135 101 C137 73 148 55 167 51 C184 47 199 56 205 71 C212 89 207 115 206 140 C204 162 205 180 215 188 C227 197 235 181 237 158 C240 130 235 102 237 73 C238 48 241 25 255 11 C271 -5 295 -3 311 14 C325 29 319 55 314 79 C308 105 302 126 303 151 C304 173 309 187 322 190 C340 194 350 177 358 151 C365 129 371 115 387 113 C403 110 415 124 415 142 C415 181 397 211 373 228 C354 242 329 246 307 235 C291 229 284 215 278 206 C273 199 268 200 264 205 C254 218 255 241 249 268 C244 297 229 324 205 325 C190 326 177 316 172 300 C166 282 170 254 169 231 C169 215 165 208 160 208 C150 208 144 224 135 240 C126 258 119 270 106 274 C92 280 73 272 64 260 C47 238 50 199 61 170 Z"
    /// how the mark sits in that canvas: translate(dx dy) scale(s)
    static let dx = -7.91745179063361
    static let dy = 9.81221083550003
    static let scale = 0.248412534435262
}

/// The mark as a SwiftUI shape.
struct MarkShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let tokens = FermentedYogurtMark.path.split(whereSeparator: { $0 == " " || $0 == "\n" })
        var index = 0
        while index < tokens.count {
            switch tokens[index] {
            case "M":
                guard index + 2 < tokens.count, let x = Double(tokens[index + 1]), let y = Double(tokens[index + 2]) else { break }
                path.move(to: point(x, y, in: rect))
                index += 3
            case "C":
                guard index + 6 < tokens.count,
                      let x1 = Double(tokens[index + 1]), let y1 = Double(tokens[index + 2]),
                      let x2 = Double(tokens[index + 3]), let y2 = Double(tokens[index + 4]),
                      let x3 = Double(tokens[index + 5]), let y3 = Double(tokens[index + 6]) else { break }
                path.addCurve(
                    to: point(x3, y3, in: rect),
                    control1: point(x1, y1, in: rect),
                    control2: point(x2, y2, in: rect),
                )
                index += 7
            default:
                index += 1
            }
        }
        return path
    }

    /// a point of the path, fitted into the canvas and then into the rectangle
    private func point(_ x: Double, _ y: Double, in rect: CGRect) -> CGPoint {
        let fittedX = FermentedYogurtMark.dx + FermentedYogurtMark.scale * x
        // the canvas flips y, the way SVG does
        let fittedY = 100 - (FermentedYogurtMark.dy + FermentedYogurtMark.scale * y)
        return CGPoint(x: rect.minX + fittedX * rect.width / 100, y: rect.minY + fittedY * rect.height / 100)
    }
}
