# Pi Roam Browser

Open a real Chromium tab beside your Pi Roam conversation. Ask Pi to try a workflow, take control when you need to, then point to the exact element you want changed.

![In Pi Roam, a reviewer pins a comment to the Explore button, sends it to Pi, and sees the button change to View route.](docs/demo.gif)

*The demo uses a local example page and a scripted agent.*

## Install

In **Plugins → Add plugin**, paste the following source, review it and install:

```text
git:github.com/rolandkakonyi/pi-roam-browser@main
```

Open an owner-only session with an accessible working folder, then choose **+ → Browser**. Select **Install Chromium** if prompted. The plugin downloads Playwright's matching Chromium build on the Pi Roam server. It doesn't use your personal Chrome profile.

- **Requirements:** Pi Roam 1.10 or later in the 1.x series, network access for installation, and a host that supports sandboxed Chromium. For Linux setup, see [Contributing](CONTRIBUTING.md#run-locally).
- **Updates:** `@main` follows the branch when you update the plugin. To pin a release, replace `@main` with a [published tag](https://github.com/rolandkakonyi/pi-roam-browser/releases). Install only sources you trust: plugin code runs on the server.

> **Experimental remote sessions:** SSH and Radius sessions use a relay on the session machine; see the limitations and security caveats below and in [SECURITY.md](SECURITY.md). Do not rely on this as a network isolation boundary.

## Try it

> Open http://localhost:3000, try signing up with a test account, and check the console for errors.

Pi's browser tools open the pane without moving focus out of chat. You can also enter an HTTP(S) URL yourself. For a local session, `localhost` means the machine running Pi Roam. For an SSH or Radius session, Chromium stays on Pi and HTTP(S) traffic is proxied through the session machine, where `localhost` is resolved. Remote support requires Node.js on that machine and a Pi machine connection using `RemoteExecutionEnv`; other machine backends are refused. Remote uploads and downloads are not supported. Remote profiles are isolated by conversation and machine. Proxy settings reduce direct-network bypass but are not a complete network sandbox.

- **Take control.** Click **Take over** or interact with the page. For local sessions, Pi's browser tools pause across the project until you click **Resume**. For remote sessions, control and sign-ins are isolated per conversation and machine. Closing the pane or sending feedback does not resume control.
- **Give feedback.** Select **Annotate**, click an element or drag over a region, and save a comment. Edit or remove numbered comments before **Send to Pi**. Send drafts before closing the pane or switching conversations.
- **Inspect the page.** Open **Developer tools** for console messages, errors, network summaries or element inspection. Refresh to see new entries. Network summaries include URLs, not response bodies.
- **Transfer files.** For local sessions only, enter a Playwright selector and a project-relative path. Upload a regular file or save a download to a new file in an existing directory inside the working folder.

### Test a responsive layout

Drag the divider to change the page's actual viewport. Click the dimensions for mobile, tablet, desktop, custom sizes or rotation. A fixed viewport scales to fit the pane. Choose **Fit pane** to return to automatic sizing. Resizing pauses while you annotate.

<img src="docs/browser.png" width="800" alt="The Mobile preset shows a 390 by 844 CSS pixel viewport beside the agent's layout review.">

## Before you sign in

**Use test accounts.** Conversations have separate tabs but share a project's sign-ins and site storage. The conversation picker switches between the main agent and its subagents. A session without a project has its own profile. After 30 minutes without interaction Chromium closes, discarding tabs but keeping site data in `rolandkakonyi.browser/` under Pi's data directory.

**Check the whole screen before sending.** Each comment includes a full viewport JPEG, the URL, coordinates and available DOM and style details. Previously sent messages can be seen if you share the session later.

Takeover pauses browser tools, not scripts already running or other tools such as the shell. Read the [security boundaries and private reporting instructions](SECURITY.md) before using authenticated sites.

## Agent tools

Pi Roam exposes `rolandkakonyi__browser__tools` through code mode. Use **Browser tools** in Settings to switch individual tools off. `evaluate` executes arbitrary JavaScript expressions, including promises, in the active page. It can read or change authenticated site data. Disabling it does not prevent other interactions with signed-in sites.

```js
await tools.rolandkakonyi__browser__tools__navigate({ url: 'http://localhost:3000' });
text(await tools.rolandkakonyi__browser__tools__read({}));
text(await tools.rolandkakonyi__browser__tools__diagnostics({ panel: 'errors' }));
image(await tools.rolandkakonyi__browser__tools__screenshot({}));
```

## Contribute

See [Contributing](CONTRIBUTING.md) for setup and tests. [Report a bug or suggest a feature](https://github.com/rolandkakonyi/pi-roam-browser/issues/new/choose). Report security concerns [privately](https://github.com/rolandkakonyi/pi-roam-browser/security/advisories/new).

## License

<img src="docs/icon.svg" width="32" align="left" alt="">

[MIT](LICENSE). Pi Roam Browser is an independent plugin for Pi Roam.
