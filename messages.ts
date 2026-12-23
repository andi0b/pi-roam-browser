import { browserPlugin } from "./plugin.ts";

export const messages = browserPlugin.messages({
	en: {
		title: "Browser",
		tools: "Browser tools",
		note: "Control Chromium in a private conversation. Tabs share project sign-ins. Taking over pauses agent access for the entire project.",
		hidden: "Agents cannot control the browser.",
		denied: "Browser requires an owner-only session with an accessible working folder.",
		error: (reason: string) => reason,
		tool: (label: string) => label,
	},
});
