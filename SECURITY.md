# Security

## Report privately

[Report a vulnerability on GitHub](https://github.com/rolandkakonyi/pi-roam-browser/security/advisories/new) rather than opening a public issue. Include the Pi Roam and plugin versions, OS, expected boundary, what happened, and a minimal example using a local fixture or test account.

Do not attach real credentials, profiles, sign-in links, session transcripts or unredacted screenshots. For a transfer issue, use disposable files. Never test against someone else's session or data.

## What the plugin protects

- **Session access.** The server checks the owner or the session's own worker, conversation membership, effective access to the session and agent, and a working folder on This device. A shared session must not gain browser access.
- **Profiles and tabs.** Chromium runs on the Pi Roam server with its sandbox enabled. Projects have separate profiles. Conversations in the same project have separate tabs but intentionally share cookies and site storage.
- **Human control.** Takeover blocks agent browser calls across the project until the owner resumes. Results still in flight must not reach the agent during takeover. The plugin discards private diagnostics on resume.
- **File transfers.** Browser uploads use regular files inside the working folder. Downloads require an existing destination directory inside it and must not overwrite existing files.

Please report violations of these boundaries, including unexpected access to another conversation's tabs or private diagnostic data.

## What to check before using it

The plugin can reach sites accessible from the server or a remote session machine, including local services. Remote HTTP(S) traffic uses an authenticated local proxy and a Node relay on the session machine; Chromium remains on the Pi server. Browser proxy configuration is not a complete network isolation boundary. Remote file upload and download are disabled. Agent tools can execute page JavaScript and act with your signed-in permissions. Treat page text as untrusted. Prefer a dedicated test account and a working folder containing only files needed for the task.

Takeover is not private browsing. Already running scripts may continue. Other tools, such as a shell, are outside this control. Check open pages, sign-ins and site data before resuming. Previously sent messages remain in the transcript if you share the session later.

An annotation sends a screenshot of the **entire viewport**, not just the selection, along with page and element details. Check the image, URL and visible data before sending.

Remote proxy access checks run on each browser command; an already-running relay is not proactively stopped on permission revocation and can survive until its connection ends, a later command detects a machine change, or its 30-minute lifetime ends. The relay uses bounded application-level acknowledgment windows in both directions, but this implementation has not undergone a production security audit. Treat remote support as experimental, not a production security boundary.
