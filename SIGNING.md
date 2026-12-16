# ChatDock macOS signing

## What belongs in Git

| Location | Contents |
| --- | --- |
| `package.json` | The macOS bundle identifier `com.dundermifflincapital.chatdock` and Dunder Mifflin Capital’s public Team ID, `GS79D5THLX`. These identify the app and signing team for official builds. |
| `tools/` and `signing.local.example.json` | Build and signing scripts, macOS entitlements, and a sample configuration. |
| `signing.local.json` (ignored by Git) | Which certificate and notarization profile to use on this Mac. The certificate fingerprint and keychain profile name can change independently of the repository. |
| macOS keychain or CI secret store | The certificate’s private key and notarization credentials. Keep exported `.p12` files, their passwords, and Apple `.p8` keys outside the repository. |

Anyone with a clone can run `npm test` and build an app for local testing with `npm run bundle:contributor`, without an Apple certificate. To distribute a fork independently, set its own bundle identifier and Team ID in `package.json`, review the app name and local data profile in `desktop/main.cjs`, and sign with the fork’s own identity.

Contribution checks run without project secrets. If you automate releases, restrict signing and notarization to a macOS job that runs reviewed code, such as a protected release tag. In GitHub Actions, use a restricted deployment environment for [release secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).

## Set up the signing Mac

Copy the sample configuration and list the signing identities whose private keys are available on this Mac.

```sh
cp -n signing.local.example.json signing.local.json
security find-identity -v -p codesigning
```

| Local configuration key | Environment override | Value |
| --- | --- | --- |
| `developmentSHA1` | `CHATDOCK_DEV_SIGN_IDENTITY` | The 40-character fingerprint of the team’s **Apple Development** certificate. Required for the official development build and its Rust launcher. |
| `releaseIdentity` | `CHATDOCK_SIGN_IDENTITY` | The fingerprint or full name of the **Developer ID Application** certificate. Optional when the keychain contains exactly one usable identity of this type for the team. |
| `notaryProfile` | `CHATDOCK_NOTARY_PROFILE` | The keychain profile name set with `notarytool store-credentials`. Required for notarization. |

The build verifies the app’s signature and Team ID before installing it or creating a DMG. When you renew the development certificate, update its fingerprint in the local configuration and rebuild the Rust launcher. The official development build requires the configured identity. The contributor build is the explicit option for ad hoc signing.

## Migrate an existing development installation

The development and distribution builds use the same bundle identifier from `package.json`. The helper app identifiers are derived from it. The development installer preserves an existing copy if its identifier or certificate differs.

1. Quit ChatDock. If `~/Applications/ChatDock.app` still uses the old bundle identifier, move it to a backup folder outside Applications.
2. Run `npm run bundle` and open `~/Applications/ChatDock.app`. The official build keeps its existing data profile.
3. If macOS prompts for screen recording access, grant it to the new copy, then quit and reopen the app. In **ChatDock → Settings… → Check previews**, verify that thumbnails are available. macOS manages microphone and camera permissions separately.

macOS uses both the bundle identifier and the code signature to identify the app. When switching from Apple Development to Developer ID, macOS may ask for permission again. See [Apple’s technical note on code signing requirements](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements).

## Create the distribution certificate

1. Sign in as the **Account Holder** for **Dunder Mifflin Capital** (Team ID `GS79D5THLX`). If the team has already backed up a distribution identity, import its password-protected `.p12` file into the signing Mac’s keychain.
2. In **Xcode → Settings → Accounts**, select the Apple account, then choose **Dunder Mifflin Capital → Manage Certificates… → + → Developer ID Application**. Xcode installs the certificate and its private key in the keychain. Use **Developer ID Application** for ChatDock’s app and DMG. **Developer ID Installer** is for `.pkg` packages.
3. Run `security find-identity -v -p codesigning`. Look for a **Developer ID Application** identity whose name ends with **(GS79D5THLX)**. Back up the identity as an encrypted `.p12` in a protected location outside the project.

The Account Holder can also create the certificate in the [Apple Developer portal](https://developer.apple.com/account/resources/certificates/list). Generate a certificate signing request in Keychain Access on the signing Mac. Upload the `.certSigningRequest`, then install the downloaded `.cer` on that same Mac. See [Apple’s Developer ID certificate guide](https://developer.apple.com/help/account/certificates/create-developer-id-certificates).

## Notarize and verify the DMG

Generate an app-specific password under **Sign-In and Security** in your [Apple Account](https://account.apple.com/). Replace the example email address and enter the password when prompted in Terminal. Set up the keychain profile once on the signing Mac.

```sh
xcrun notarytool store-credentials ChatDock-Dunder \
  --apple-id 'account@example.com' --team-id GS79D5THLX
```

Run the following from the project root. If the team has multiple valid Developer ID Application certificates in the keychain, use `CHATDOCK_SIGN_IDENTITY` to select the certificate by its public fingerprint.

```sh
export CHATDOCK_NOTARY_PROFILE=ChatDock-Dunder
npm run dmg:notarize
```

The script signs the app and the DMG, submits the DMG to Apple, waits for **Accepted**, then staples and validates the notarization ticket. Distribute the resulting `dist/*-notarized.dmg`. To test the install as a user would, download the DMG on another Mac of the target architecture, open it, and drag ChatDock into Applications. Use Apple Development DMGs for local testing. See [Apple’s notarization guide](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow).

## Prepare a GitHub Release

ChatDock uses Electron’s built-in updater and the [public Electron update service](https://github.com/electron/update.electronjs.org). Set the public GitHub repository on the signing Mac at build time.

```sh
export CHATDOCK_UPDATE_REPOSITORY='OWNER/REPO'
export CHATDOCK_NOTARY_PROFILE=ChatDock-Dunder
npm run release:github-assets
```

The command notarizes and staples the app, then packages that same app in a notarized DMG and an update ZIP. It writes the pair to `dist/ChatDock-<version>-darwin-<arch>-github/`. The GitHub repository is part of the signed app’s configuration for this build. Apple Development, contributor, and standalone DMG builds omit that setting.

1. Build on a Mac for each architecture you plan to distribute. Check the version in `package.json` before building. The public installer is `ChatDock-<arch>.dmg` and the updater archive is `ChatDock-<version>-darwin-<arch>.zip`.
2. Commit and push the release source and its matching tag, such as `v1.4.5` for version `1.4.5`. From that checkout on the signing Mac, authenticate the [GitHub CLI](https://cli.github.com/) with write access to the release repository. Then run `npm run release:github -- /path/to/notes.md`. The command publishes Apple silicon by default. Pass `arm64 x64` after the notes path when both architectures are ready.
3. The command verifies the remote tag, the installer signature and notarization, the updater ZIP, and the uploaded names and SHA-256 digests. It publishes only after verifying the draft and checks the public latest-download URL. Retry with the same files if a draft upload is interrupted. The command reuses assets whose digests match and stops if they differ.
4. Before relying on automatic updates for users, test the transition between two official versions. Start with the first installed from the DMG. Check that the update installs and relaunches, and that your Google Chat session and screen-sharing previews still work. Keep the bundle identifier and signing team consistent across releases.
