<img align="right" src="assets/chatdock-icon.png" alt="ChatDock app icon" width="96" height="96">

# ChatDock

**Google Chat as a real Mac app.** ChatDock keeps your conversations in their own window, shows unread messages in the Dock, and keeps running when you close the window, so you never miss a message.

[![Latest release](https://img.shields.io/github/v/release/pierseven/chatdock?label=release)](https://github.com/pierseven/chatdock/releases/latest)
[![macOS 13+](https://img.shields.io/badge/macOS-13%2B-black?logo=apple)](#install)
[![Apple silicon](https://img.shields.io/badge/Apple%20silicon-M1%2B-black)](#install)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**[⬇︎ Download ChatDock for Mac](https://github.com/pierseven/chatdock/releases/latest/download/ChatDock-arm64.dmg)** · [Website](https://pierseven.app) · [Release notes](https://github.com/pierseven/chatdock/releases)

![ChatDock on a Mac desktop, with a call window and an unread badge in the Dock](https://pierseven.app/assets/hero.jpg)

## Features

- **Stay signed in.** ChatDock keeps your Google Chat session across launches.
- **Keeps running in the background.** Close the window and ChatDock stays in the Dock. Quit with ⌘Q when you mean it.
- **See unread messages at a glance.** The Dock icon shows an unread count and can bounce when a new message arrives.
- **Take calls in a separate window.** Use your mic and camera, and share a screen or a window while you keep chatting.
- **Make it yours.** Start ChatDock at login and choose English, French, Spanish, Italian or your Mac’s language.
- **Updates itself.** Official builds check GitHub for new versions and install them when you restart.

<img src="https://pierseven.app/assets/settings.png" alt="ChatDock settings: language, open at login, Dock bounce, and camera, microphone, screen sharing and Bluetooth permissions" width="420">

## Install

**Requirements:** a Mac with Apple silicon (M1 or later), macOS 13 Ventura or later, and a Google account with access to Google Chat. Intel Macs are not supported.

1. **[Download ChatDock-arm64.dmg](https://github.com/pierseven/chatdock/releases/latest/download/ChatDock-arm64.dmg)**. This link always points to the latest version.
2. Open the DMG and drag **ChatDock.app** onto **Applications**.
3. Open ChatDock from **Applications** and sign in to Google.

ChatDock is signed with a Developer ID and notarized by Apple, so it opens without security warnings.

### Updates

ChatDock checks for updates automatically. Use **ChatDock → Check for Updates…** to check manually. When an update is ready, restart to apply it, or keep working and it will be installed the next time ChatDock starts.

## Privacy

Your messages go directly between your Mac and Google, and your Google session is stored only on your Mac. ChatDock does not add analytics to the chat window. If you choose to contact support or suggest a feature, that interaction is handled separately by UserJot. Read the full [privacy policy](https://pierseven.app/privacy.html).

## Troubleshooting

**How do I quit ChatDock?** Closing the window keeps ChatDock running so you still get notifications. Press **⌘Q** or choose **ChatDock → Quit ChatDock**.

**“Previews unavailable” when sharing your screen.** Open **ChatDock → Settings…** (⌘,), enable **Screen sharing** if needed, and select **Check previews**. If previews are still unavailable, allow ChatDock in **System Settings → Privacy & Security → Screen & System Audio Recording** (called **Screen Recording** on some versions of macOS), then quit and reopen ChatDock. On macOS 15 and later, you can also try **Use the macOS picker** during a call. See [Apple’s screen recording guide](https://support.apple.com/guide/mac-help/control-access-screen-system-audio-recording-mchld6aa7d23/27/mac/27).

**Camera or microphone blocked.** Check that the device is enabled in **ChatDock → Settings…** and that ChatDock is allowed under **Camera** or **Microphone** in **System Settings → Privacy & Security**. Reopen ChatDock after changing the macOS setting.

Still stuck? [Open an issue](https://github.com/pierseven/chatdock/issues/new) with your ChatDock version, macOS version, and the steps to reproduce the problem. Remove account details and conversation content from screenshots and logs.

## Build from source

On a Mac with Apple silicon, install Node.js 24 with npm and its C headers, plus Swift and Clang from Xcode or its Command Line Tools (`xcode-select --install`). Then run these commands from the project root.

```sh
npm test
npm run bundle:contributor
open dist/*-contributor/ChatDock.app
```

The first build downloads the pinned Electron runtime and checks it against Electron’s published SHA-256 checksum. The contributor build uses an ad hoc signature, runs from `dist/` with its own local Google Chat profile, and requires no Apple Developer account. macOS may ask for permissions again after a rebuild.

To run the packaged app’s self-test, which checks session handling, the Dock badge and call windows with local test pages and a temporary profile:

```sh
./dist/*-contributor/ChatDock.app/Contents/MacOS/ChatDock --self-test
```

### Project layout

| Path | Responsibility |
| --- | --- |
| [desktop/](desktop/) | Electron app, Google Chat and call windows, preferences, permissions, and tests |
| [tools/](tools/) | Native macOS integration, app packaging, code signing, and DMG creation |
| [src/main.rs](src/main.rs) and [build.rs](build.rs) | Optional Rust launcher that verifies and opens the official development build |
| [package.json](package.json) and [Cargo.toml](Cargo.toml) | App and launcher versions, which should be updated together |

## Contributing

Contributions are welcome. Run `npm test` before submitting a change. For changes to calls, window behavior or permissions, try the relevant flow in the packaged app and describe what you tested in your pull request.

GitHub Actions runs the unit tests and builds the contributor app on macOS for pull requests and pushes to `main`. These checks use an ad hoc signature and require no project secrets.

<details>
<summary><strong>Packaging a release (maintainers)</strong></summary>

The official development and distribution builds share the bundle identifier in [package.json](package.json). The repository holds the public signing settings and a [configuration template](signing.local.example.json). Certificate selection belongs in the Git-ignored `signing.local.json`. Private keys and notarization credentials belong in the macOS keychain. Follow the [signing and notarization guide](SIGNING.md) to set up a signing Mac or to configure your own identity for a fork.

| Command | Result |
| --- | --- |
| `npm run bundle` | Builds with Apple Development signing and installs to `~/Applications/ChatDock.app`. Add `-- --no-install` to build only. |
| `npm run dmg` | Creates an Apple Development disk image for local testing. |
| `npm run dmg:release` | Creates a disk image signed with Developer ID Application. |
| `npm run dmg:notarize` | Signs the app and DMG, submits the DMG to Apple, then staples and validates the accepted ticket. |
| `npm run release:github-assets` | Prepares the notarized installer DMG and the update ZIP for a public GitHub Release. |

Release artifacts go in `dist/`. See the [GitHub Releases instructions](SIGNING.md#prepare-a-github-release) for the repository setting and the files to attach. The release command verifies and publishes the installer as `ChatDock-arm64.dmg`. The website and this README link directly to that file on the latest release. Install the DMG on an Apple silicon Mac before publishing it.

To use the optional launcher, install Rust and Cargo, install the signed development build with `npm run bundle`, then run `cargo run --offline` from the project root.

</details>

## License

ChatDock is licensed under the [MIT License](LICENSE). Packaged builds include this license and the upstream Electron and Chromium license notices.

ChatDock is an independent project by [Pier Seven](https://pierseven.app). It is not affiliated with, endorsed or sponsored by Google LLC. Google Chat is a trademark of Google LLC.
