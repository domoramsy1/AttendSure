import ExpoModulesCore
import Foundation
import UIKit

private final class AttendSurePreviewDelegate: NSObject, UIDocumentInteractionControllerDelegate {
  weak var presenter: UIViewController?
  private let onFinish: () -> Void

  init(presenter: UIViewController?, onFinish: @escaping () -> Void) {
    self.presenter = presenter
    self.onFinish = onFinish
  }

  func documentInteractionControllerViewControllerForPreview(_ controller: UIDocumentInteractionController) -> UIViewController {
    return presenter ?? UIViewController()
  }

  func documentInteractionControllerDidEndPreview(_ controller: UIDocumentInteractionController) {
    onFinish()
  }

  func documentInteractionControllerDidDismissOptionsMenu(_ controller: UIDocumentInteractionController) {
    onFinish()
  }
}

public final class AttendSureDownloadsModule: Module {
  private var activeController: UIDocumentInteractionController?
  private var activeDelegate: AttendSurePreviewDelegate?

  public func definition() -> ModuleDefinition {
    Name("AttendSureDownloads")

    AsyncFunction("saveBase64ToDownloads") { (base64Data: String, filename: String, _: String) -> [String: String] in
      guard let data = Data(base64Encoded: base64Data, options: .ignoreUnknownCharacters), !data.isEmpty else {
        throw NSError(
          domain: "AttendSureDownloads",
          code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Invalid or empty file data."]
        )
      }

      let safeName = self.sanitizeFilename(filename)
      let fm = FileManager.default
      let docsDir = try fm.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      let downloadsDir = docsDir.appendingPathComponent("Downloads", isDirectory: true)
      if !fm.fileExists(atPath: downloadsDir.path) {
        try fm.createDirectory(at: downloadsDir, withIntermediateDirectories: true)
      }

      var targetUrl = downloadsDir.appendingPathComponent(safeName)
      if fm.fileExists(atPath: targetUrl.path) {
        let ext = targetUrl.pathExtension
        let stem = targetUrl.deletingPathExtension().lastPathComponent
        var counter = 1
        while fm.fileExists(atPath: targetUrl.path) && counter < 500 {
          let nextName = ext.isEmpty ? "\(stem) (\(counter))" : "\(stem) (\(counter)).\(ext)"
          targetUrl = downloadsDir.appendingPathComponent(nextName)
          counter += 1
        }
      }

      try data.write(to: targetUrl, options: .atomic)
      let savedName = targetUrl.lastPathComponent
      return [
        "uri": targetUrl.absoluteString,
        "filename": savedName,
        "displayPath": "Files / AttendSure / Downloads / \(savedName)"
      ]
    }

    AsyncFunction("openFile") { (uriString: String, _: String) -> Bool in
      guard let url = self.resolveLocalFileUrl(uriString) else { return false }
      guard FileManager.default.fileExists(atPath: url.path) else { return false }
      guard let rootVC = self.topViewController() else { return false }

      let controller = UIDocumentInteractionController(url: url)
      let delegate = AttendSurePreviewDelegate(presenter: rootVC) { [weak self] in
        DispatchQueue.main.async {
          self?.activeController = nil
          self?.activeDelegate = nil
        }
      }
      controller.delegate = delegate
      self.activeController = controller
      self.activeDelegate = delegate

      if controller.presentPreview(animated: true) {
        return true
      }
      if controller.presentOptionsMenu(from: rootVC.view.bounds, in: rootVC.view, animated: true) {
        return true
      }
      self.activeController = nil
      self.activeDelegate = nil
      return false
    }.runOnQueue(.main)

    AsyncFunction("shareFile") { (uriString: String, _: String, _: String) -> Bool in
      guard let url = self.resolveLocalFileUrl(uriString) else { return false }
      guard FileManager.default.fileExists(atPath: url.path) else { return false }
      guard let rootVC = self.topViewController() else { return false }

      let activityVC = UIActivityViewController(activityItems: [url], applicationActivities: nil)
      if let popover = activityVC.popoverPresentationController {
        popover.sourceView = rootVC.view
        popover.sourceRect = CGRect(x: rootVC.view.bounds.midX, y: rootVC.view.bounds.midY, width: 1, height: 1)
      }
      rootVC.present(activityVC, animated: true)
      return true
    }.runOnQueue(.main)
  }

  private func resolveLocalFileUrl(_ rawUri: String) -> URL? {
    let trimmed = rawUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    if let parsed = URL(string: trimmed), parsed.isFileURL {
      return parsed
    }
    if trimmed.hasPrefix("file://") {
      let withoutScheme = String(trimmed.dropFirst("file://".count))
      let decoded = withoutScheme.removingPercentEncoding ?? withoutScheme
      return URL(fileURLWithPath: decoded)
    }
    if trimmed.hasPrefix("/") {
      return URL(fileURLWithPath: trimmed)
    }
    return nil
  }

  private func sanitizeFilename(_ raw: String) -> String {
    let invalid = CharacterSet(charactersIn: "/\\:*?\"<>|\r\n\t")
    let cleaned = raw.components(separatedBy: invalid).joined(separator: "_").trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmed = cleaned.hasPrefix(".") ? String(cleaned.drop(while: { $0 == "." })) : cleaned
    return trimmed.isEmpty ? "AttendSure_Export.bin" : String(trimmed.prefix(140))
  }

  private func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let activeScene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
    let keyWindow =
      activeScene?.windows.first(where: { $0.isKeyWindow }) ??
      scenes.flatMap { $0.windows }.first(where: { $0.isKeyWindow }) ??
      activeScene?.windows.first
    var top = keyWindow?.rootViewController
    while let presented = top?.presentedViewController {
      top = presented
    }
    return top
  }
}
