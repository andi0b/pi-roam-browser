# Pi Roam Browser

Control a real Chromium tab beside a Pi Roam conversation. You and Pi see the same page. Open a local app or an HTTP(S) site, test its layout, and send Pi comments attached to elements or regions. The site needs no instrumentation.

## Install

In Pi Roam, open **Plugins → Add plugin** and enter `git:github.com/rolandkakonyi/pi-roam-browser@main`. Review and install the source. Pi Roam runs plugin code on the server, so install only sources you trust.

In an owner-only session with a working folder on **This device**, select **+ → Browser**. If prompted, click **Install Chromium**. This uses the plugin's pinned Playwright CLI and the local Playwright browser cache, not your personal Chrome profile. The host needs network access for the download and must support sandboxed Chromium.

## Use the pane

- Enter a URL or ask Pi to open one. For example: “Open localhost:3000, try signing up with an invalid email, and check for console errors.” Pi's browser tools open the pane without moving focus out of chat. `localhost` refers to the Pi Roam server.
- Click **Take over** or interact with the page to pause the project's browser tools. **Resume** returns control. Closing the pane does not resume control. The conversation picker switches between the main agent and its subagents when available.
- New tabs fit the pane by default. Drag the divider to change the page layout. The viewport stays steady while you annotate. Choosing a preset, entering dimensions, rotating or asking Pi to resize fixes that tab’s CSS viewport and scales the image to fit. Click the dimensions and select **Fit pane** to return to automatic sizing.
- Select **Annotate**, click an element or drag a rectangle, write a comment and save it. Edit or remove numbered comments before **Send to Pi**. Each comment sends a full viewport JPEG, URL, viewport, coordinates and available DOM and style details. Review the entire viewport for sensitive content. Sending does not resume automation. Unsent comments live in the open pane; send them before closing or switching conversations.
- Use **Developer tools** for recent console messages, errors, network request summaries and element inspection. Refresh to see new entries. The network view shows method, status, resource type and URL, not response bodies.
- **File transfer** takes a Playwright selector and a project-relative path. Upload from an existing regular file, or click a download link to save to a new file in an existing folder. Paths are confined to the conversation's local working folder, including after resolving symlinks.

## Access and storage

Each project has a persistent Chromium profile on the Pi Roam server. Conversations have separate tabs but **share sign-ins and site storage**. A session without a project has its own profile. After 30 minutes without interaction Chromium closes, discarding open tabs but keeping persistent site data. Profiles are under `rolandkakonyi.browser/` in the Pi's data directory. Signing out of a site affects the entire profile.

Browser access requires the owner or that session's worker, with no other participants granted access to the session or its agent. The plugin checks this on every command. This does not make old chat messages or attachments private if you share the session later.

Takeover blocks new agent browser calls, cancels supported in-flight actions, discards pending results and keeps takeover diagnostics out of the agent's log. It is not a private browsing mode. It cannot undo scripts already running, stop the website itself or restrict independent shell tools. After Resume, Pi can inspect the resulting page and act with the project's sign-ins. Use dedicated test accounts and close sensitive pages before resuming.

## Agent tools

Pi Roam exposes `rolandkakonyi__browser__tools` through code mode. Use **Browser tools** in Settings to switch individual tools off. `evaluate` executes arbitrary JavaScript expressions, including promises, in the active page. It can read or change authenticated site data. Disabling it does not prevent other interactions with signed-in sites.

```js
await tools.rolandkakonyi__browser__tools__navigate({ url: 'http://localhost:3000' });
text(await tools.rolandkakonyi__browser__tools__read({}));
text(await tools.rolandkakonyi__browser__tools__diagnostics({ panel: 'errors' }));
image(await tools.rolandkakonyi__browser__tools__screenshot({}));
```

## Develop

Use Node.js 26.15.1 or later and npm. Playwright is a runtime dependency; Pi Roam supplies the plugin API. The tests use temporary profiles, local HTTP fixtures and a scripted model, not an existing Pi or personal browser session.

```sh
npm ci --ignore-scripts
npm exec -- playwright install chromium --no-shell
npm run check
npm test
npm run test:page
npm run test:e2e
```

The end-to-end test runs a real Pi Roam test server and two browsers: one for the Pi UI and one for the page inside the pane.
