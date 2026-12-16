# ChatDock feedback

## Configuration

- `desktop/feedback-config.cjs` sets the public Features board, the first-party support page, and the support email. `supportPresentation: 'window'` opens a sandboxed window with its own persistent support session. Use `'browser'` to open the same form in the default browser. In the browser, select **Start a private message** to open the composer. A user who switches presentation may have a separate UserJot guest session.
- The website's `support.js` uses the public UserJot project ID shown in **Settings → MCP & API**. An API token or signed identity is unnecessary for these flows.
- The release history opens the canonical GitHub Releases page from the Help menu. The updater continues to use its existing settings.
- ChatDock's bundle uses the same value for both the version and build number. Reporting an issue opens an editable draft with that value, the macOS version, and the app architecture prefilled. Users can edit or remove those lines before sending.

## Review and activation

1. Confirm that the workspace is on the intended plan, that **Conversations** accepts new messages, and that someone monitors the private inbox. Turn off Juno if support will be handled by the team. Confirm that the public **Features** board accepts guest contributions. Review the portal's **Bugs**, **Roadmap**, and **Updates** visibility against the approved product scope.
2. Review the support notice and updated privacy text in the site worktree. Confirm the support email works as a fallback. Check that the standalone support page and widget match the selected workspace before enabling the app in production.
3. Review both builds before releasing either change. Once approved, publish the website first so the app has a working support destination at launch. Verify the three Help entries and the direct support URL after the website is available.
4. To suspend both feedback commands in a new build, set `enabled: false` in the app configuration. To suspend the website widget, empty the project ID in `support.js`; the email contact remains available. The app can switch to `'browser'` if only the embedded view misbehaves.

## Tests

Run `npm test` with Node 24, then run the packaged app with `--self-test`. The latter simulates the support site and browser launcher to verify direct opening, isolated storage, automatic prefilling, and fallback for an HTTP error. Separately test the real widget without submitting from a local preview:

- Open Report an Issue from the Help menu. The version, OS and architecture appear in the editable draft. Change or remove the details before sending, then inspect the address and verify that it has no fragment.
- With UserJot blocked, the page displays the email route and offers a copy action for the diagnostic details. The embedded page also offers the browser route.
- Check keyboard focus, light and dark themes, and the translations on the packaged macOS build. Use a test workspace for a submitted ticket and confirm visibility with a second session.
