import Combine
import SwiftUI
import UIKit

/// The phone shows the page itself, or the remote while the page is on the TV.
final class PhoneViewController: UIViewController {
    private let stage = UIView()
    private let remote = UIHostingController(rootView: RemoteView(deck: .shared))
    private var subscription: AnyCancellable?
    private var tvRegistration: AnyObject?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        addChild(remote)
        for child in [stage, remote.view!] {
            child.frame = view.bounds
            child.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(child)
        }
        remote.didMove(toParent: self)

        let deck = Deck.shared
        subscription = deck.$isOnTv.combineLatest(deck.$failed).sink { [weak self] isOnTv, failed in
            self?.remote.view.isHidden = !isOnTv && !failed
        }
        deck.phone = stage

        if #available(iOS 27.0, *) {
            // Without this iOS 27 only mirrors the phone
            let configuration = UISceneConfiguration(name: nil, sessionRole: .windowExternalDisplayNonInteractive)
            configuration.delegateClass = TvScene.self
            tvRegistration = registerSceneAccessory(.externalNonInteractive(sceneConfiguration: configuration))
        }
    }
}

struct RemoteView: View {
    @ObservedObject var deck: Deck

    private let accent = Color(red: 0.957, green: 0.706, blue: 0.102)

    var body: some View {
        VStack(spacing: 32) {
            Spacer()
            if deck.failed {
                notice("No se ha podido abrir Vinyl Share. Comprueba la conexión.", action: "Reintentar") { deck.load() }
            } else if let state = deck.state {
                if state.message.isEmpty && state.action.isEmpty {
                    player(state)
                } else {
                    notice(state.message, action: state.action) { deck.press(.action) }
                }
                Spacer()
                HStack(spacing: 12) {
                    option("Funda", symbol: "opticaldisc", isOn: state.sleeve) { deck.press(.sleeve) }
                    option("Título", symbol: "textformat", isOn: state.keepTitle) { deck.press(.title) }
                }
            }
            Spacer()
        }
        .multilineTextAlignment(.center)
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black)
        .tint(accent)
        .environment(\.colorScheme, .dark)
    }

    @ViewBuilder
    private func notice(_ text: String, action: String, run: @escaping () -> Void) -> some View {
        if !text.isEmpty { Text(text).font(.title3.weight(.semibold)) }
        if !action.isEmpty {
            Button(action, action: run)
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .foregroundStyle(.black)
        }
    }

    @ViewBuilder
    private func player(_ state: RemoteState) -> some View {
        VStack(spacing: 6) {
            Text(state.title).font(.largeTitle.bold())
            Text(state.artist).font(.title3).foregroundStyle(.secondary)
        }
        HStack(spacing: 44) {
            button("backward.fill", label: "Canción anterior", size: 30) { deck.press(.previous) }
            button(
                state.playing ? "pause.circle.fill" : "play.circle.fill",
                label: state.playing ? "Pausar" : "Reproducir", size: 84
            ) { deck.press(.toggle) }
            button("forward.fill", label: "Canción siguiente", size: 30) { deck.press(.next) }
        }
    }

    private func button(_ symbol: String, label: String, size: CGFloat, run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Image(systemName: symbol).font(.system(size: size)).frame(minWidth: 56, minHeight: 56)
        }
        .accessibilityLabel(label)
    }

    private func option(_ title: String, symbol: String, isOn: Bool, run: @escaping () -> Void) -> some View {
        Button(action: run) { Label(title, systemImage: symbol) }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .tint(isOn ? accent : .gray)
            .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}
