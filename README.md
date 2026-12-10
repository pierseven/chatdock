<img align="right" src="assets/chatdock-icon.png" alt="ChatDock app icon" width="96" height="96">

# ChatDock

ChatDock is a macOS app for Google Chat. It keeps conversations in a dedicated window, shows unread messages in the Dock, and opens calls in their own windows so you can keep chatting while you talk.

[Install](#install) · [Troubleshooting](#troubleshooting) · [Build from source](#build-from-source) · [Contributing](#contributing) · [Package a release](#package-a-release)

## Features

- **Stay signed in.** ChatDock keeps your Google Chat session across launches. Closing the main window keeps the app running in the Dock.
- **See unread messages at a glance.** The Dock icon shows an unread count and can bounce when a new message arrives.
- **Take calls in a separate window.** Use your mic and camera, and choose a screen or window to share.
- **Make it yours.** Start ChatDock at login and choose English, French, Spanish, Italian, or your Mac’s language in **ChatDock → Settings…** (⌘,).

## Install

You’ll need macOS 13 Ventura or later, an internet connection, and a Google account with access to Google Chat. See [Electron’s macOS requirements](https://www.electronjs.org/blog/electron-44-0#removed-macos-12-support).

**[Download ChatDock](https://github.com/pierseven/chatdock/releases/latest)** from the latest GitHub release.

1. Download the `.dmg` from the release’s assets. Choose `arm64` for Apple silicon or `x64` if an Intel build is available.
2. Quit ChatDock if it’s running, then open the DMG and drag **ChatDock.app** onto **Applications**. To update an existing copy, install into the same folder and choose **Replace** when Finder asks.
3. Eject the disk image, open ChatDock from **Applications**, and sign in to Google.

Official GitHub Releases builds check for updates automatically. Use **ChatDock → Check for Updates…** to check manually. When a download is ready, you can restart to apply it or continue using ChatDock and pick up the update the next time it starts.

## Troubleshooting

**“Previews unavailable” when sharing your screen.** Open **ChatDock → Settings…**, enable **Screen sharing** if needed, and select **Check previews**. The result counts the screens and windows that returned a thumbnail. If previews are still unavailable, allow the installed ChatDock in **System Settings → Privacy & Security → Screen & System Audio Recording** (called **Screen Recording** on some versions of macOS), quit ChatDock, and reopen it. On macOS 15 and later, you can also try **Use the macOS picker** during a call. See [Apple’s screen recording settings guide](https://support.apple.com/guide/mac-help/control-access-screen-system-audio-recording-mchld6aa7d23/27/mac/27).

**Camera or microphone blocked.** Check that the device is enabled in **ChatDock → Settings…** and that ChatDock is allowed under **Camera** or **Microphone** in **System Settings → Privacy & Security**. Reopen ChatDock after changing the macOS setting.

## Build from source

On a Mac, install Node.js 24 with npm and its C headers. Use a Node.js build that matches the Mac’s processor. You’ll also need Swift and Clang from Xcode or its Command Line Tools (`xcode-select --install`). Run these commands from the project root.

```sh
npm test
npm run bundle:contributor
open dist/*-contributor/ChatDock.app
```

The first build downloads the pinned Electron runtime and checks the archive against Electron’s published SHA-256 checksum. The contributor build uses an ad hoc signature and runs from `dist/` with its own local Google Chat profile. It requires no Apple Developer account. macOS may ask for permissions again after a rebuild.

Run the packaged app’s self-test against the same contributor build.

```sh
./dist/*-contributor/ChatDock.app/Contents/MacOS/ChatDock --self-test
```

The self-test checks session handling, the Dock badge, and call windows using local test pages and a temporary profile. Use **Check previews** on a Mac to verify real screen capture permissions.

### Project layout

| Path | Responsibility |
| --- | --- |
| [desktop/](desktop/) | Electron app, Google Chat and call windows, preferences, permissions, and tests |
| [tools/](tools/) | Native macOS integration, app packaging, code signing, and DMG creation |
| [src/main.rs](src/main.rs) and [build.rs](build.rs) | Optional Rust launcher that verifies and opens the official development build |
| [package.json](package.json) and [Cargo.toml](Cargo.toml) | App and launcher versions, which should be updated together |

## Contributing

Run `npm test` before submitting a change. For changes to calls, window behavior, or permissions, try the relevant flow in the packaged app and describe what you tested.

GitHub Actions runs the unit tests and builds the contributor app on macOS for pull requests and pushes to `main`. These checks use an ad hoc signature and require no project secrets.

When reporting a problem, include your ChatDock version, macOS version, Mac architecture, and how you installed or built the app. Add steps to reproduce the issue and the expected and actual behavior. Remove account details and conversation content from any screenshots or logs.

## Package a release

The official development and distribution builds share the bundle identifier in [package.json](package.json). The repository holds the public signing settings and a [configuration template](signing.local.example.json). Certificate selection belongs in the Git-ignored `signing.local.json`. Private keys and notarization credentials belong in the macOS keychain. Follow the [signing and notarization guide](SIGNING.md) to set up a signing Mac or to configure your own identity for a fork.

| Command | Result |
| --- | --- |
| `npm run bundle` | Builds with Apple Development signing and installs to `~/Applications/ChatDock.app`. Add `-- --no-install` to build only. |
| `npm run dmg` | Creates an Apple Development disk image for local testing. |
| `npm run dmg:release` | Creates a disk image signed with Developer ID Application. |
| `npm run dmg:notarize` | Signs the app and DMG, submits the DMG to Apple, then staples and validates the accepted ticket. |
| `npm run release:github-assets` | Prepares the notarized installer DMG and the update ZIP for a public GitHub Release. |

Release artifacts go in `dist/`. See the [GitHub Releases instructions](SIGNING.md#prepare-a-github-release) for the repository setting and the files to attach. Build each architecture you plan to ship and install it from the DMG on a Mac of that architecture before publishing it.

To use the optional launcher, install Rust and Cargo, install the signed development build with `npm run bundle`, then run `cargo run --offline` from the project root.

## License

ChatDock is licensed under the [MIT License](LICENSE). Packaged builds include this license and the upstream Electron and Chromium license notices.
