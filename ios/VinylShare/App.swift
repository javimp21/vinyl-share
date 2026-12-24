import AVFAudio
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        // The music keeps playing with the silent switch on and while the user is in the Spotify app
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting session: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        // Up to iOS 26 the TV arrives here on its own. From iOS 27 PhoneViewController asks for it
        let isTv = session.role == .windowExternalDisplayNonInteractive
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = isTv ? TvScene.self : PhoneScene.self
        return configuration
    }
}

final class PhoneScene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = PhoneViewController()
        window.makeKeyAndVisible()
        self.window = window
    }
}

/// The TV, connected with AirPlay screen mirroring or a cable. It only ever shows the turntable.
final class TvScene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        scene.screen.overscanCompensation = .none
        let controller = TvViewController()
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        window.isHidden = false // not key: the keyboard belongs to the phone
        self.window = window
        Deck.shared.tv = controller.view
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        Deck.shared.tv = nil
        window = nil
    }
}

/// Seen only while the turntable is not ready to be on the TV, for example during the login
final class TvViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let label = UILabel()
        label.text = "Sigue en el iPhone"
        label.textColor = .white
        label.font = .systemFont(ofSize: 44, weight: .semibold)
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])
    }
}
