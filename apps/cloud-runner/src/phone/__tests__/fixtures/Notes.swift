// The made-up app of `ios-real.test.ts` (MCH-11).
import UIKit

final class Page: UIViewController {
  private let said = UILabel()
  private let field = UITextField()
  private var notes: [String] = []

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    field.placeholder = "Title"
    field.borderStyle = .roundedRect
    field.accessibilityIdentifier = "title"
    said.text = "No notes yet"
    let add = UIButton(type: .system, primaryAction: UIAction(title: "Add") { [unowned self] _ in
      notes.append(field.text ?? "")
      said.text = "\(notes.count): \(notes.joined(separator: ", "))"
      field.text = ""
    })
    add.accessibilityIdentifier = "add"
    let all = UIStackView(arrangedSubviews: [said, field, add])
    all.axis = .vertical
    all.spacing = 24
    all.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(all)
    NSLayoutConstraint.activate([
      all.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
      all.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -24),
      all.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 40),
    ])
  }
}

@main
final class Notes: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = Page()
    window?.makeKeyAndVisible()
    return true
  }
}
