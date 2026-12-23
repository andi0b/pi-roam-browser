import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";
import { allow, contribute, defineFacet, deny, invalid, isChordError } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import {
	callerOfPrincipal,
	givesTo,
	openProcess,
	RemoteExecutionEnv,
	ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { chromium } from "playwright";
import { browserScope } from "./access.ts";
import { BROWSER_SWITCHES, Browser, BrowserToolsKind } from "./contract.ts";
import { BrowserEngine } from "./engine.ts";
import { Installer } from "./installer.ts";
import { messages } from "./messages.ts";
import { browserPlugin } from "./plugin.ts";
import { type LocalProxy, startStdioHttpProxy } from "./proxy-transport.ts";

const switches = browserPlugin.thingValue(BrowserToolsKind, "switches", switchesValue(BROWSER_SWITCHES));
const present = allow({});
const absent = deny("Browser: access denied", messages.message("denied"));

export default defineFacet((host) => {
	serveToolSwitches(host, BrowserToolsKind, BROWSER_SWITCHES, switches);
	// The engine belongs to this facet, not the page's transient remote hold.
	const installer = new Installer();
	let engine: BrowserEngine | undefined;
	let cleanup: ((scope: import("./protocol.ts").Scope) => Promise<void>) | undefined;
	let proxyFor:
		| ((
				scope: import("./protocol.ts").Scope,
				things: import("@earendil-works/pi-roam/v1").Reference<typeof Things>,
				ctx: import("@earendil-works/pi-roam/v1").Ctx<import("@earendil-works/pi-roam/v1").PiRoamPrincipal>,
		  ) => Promise<{ server: string; username: string; password: string }>)
		| undefined;
	contribute(host, browserPlugin.id("runtime"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const connections = self.registry(MachineConnections);
		const proxies = new Map<
			string,
			{
				scope: import("./protocol.ts").Scope;
				env: RemoteExecutionEnv;
				proxy: LocalProxy;
				credentials: { server: string; username: string; password: string };
				timer: NodeJS.Timeout;
			}
		>();
		const pending = new Map<string, Promise<{ server: string; username: string; password: string }>>();
		cleanup = async (scope) => {
			for (const [key, entry] of proxies) {
				if (entry.scope.conversation === scope.conversation && entry.scope.machine !== scope.machine) {
					proxies.delete(key);
					clearTimeout(entry.timer);
					await entry.proxy.close();
					await engine?.reset(entry.scope);
				}
			}
		};
		proxyFor = async (scope, things, ctx) => {
			if (!scope.machine) throw new Error("Missing remote machine.");
			const host = await reachMachine(
				things,
				connections.value,
				scope.conversation.split(":")[0] as import("@earendil-works/pi-roam/v1").WorkspaceId,
				scope.machine as import("@earendil-works/pi-roam/v1").ThingId,
				ctx,
			);
			if (!(host?.env instanceof RemoteExecutionEnv))
				throw new Error("This machine does not support the browser remote proxy.");
			const env = host.env;
			const key = `${scope.conversation}\0${scope.machine}`;
			const old = proxies.get(key);
			if (old?.env === env) return old.credentials;
			if (old) {
				proxies.delete(key);
				clearTimeout(old.timer);
				await old.proxy.close();
			}
			const existing = pending.get(key);
			if (existing) return existing;
			const opening = (async () => {
				await engine?.reset(scope);
				const username = randomBytes(24).toString("hex");
				const password = randomBytes(24).toString("hex");
				const listeners = new Set<(data: Uint8Array) => void>();
				const buffered: Uint8Array[] = [];
				const source = readFileSync(pluginFile("proxy-remote.cjs"), "utf8");
				const process = await openProcess(env.connection, {
					cwd: host.home,
					argv: ["node", "-e", source],
					onStdout: (data) => {
						if (!listeners.size) buffered.push(data);
						else for (const listener of listeners) listener(data);
					},
				});
				const proxy = await startStdioHttpProxy(
					{
						write: (data) => process.write(data),
						close: () => process.close(),
						exited: process.exited,
						onStdout: (cb) => {
							listeners.add(cb);
							for (const data of buffered.splice(0)) cb(data);
							return () => listeners.delete(cb);
						},
					},
					{ username, password },
				);
				const credentials = { server: proxy.url, username, password };
				// Bound the lifetime even if a pane keeps polling. A later request reopens it.
				const timer = setTimeout(
					() => {
						const entry = proxies.get(key);
						if (entry?.proxy !== proxy) return;
						proxies.delete(key);
						void engine?.reset(scope).finally(() => proxy.close());
					},
					30 * 60 * 1000,
				).unref();
				const entry = { scope, env, proxy, credentials, timer };
				proxies.set(key, entry);
				const forget = () => {
					clearTimeout(timer);
					if (proxies.get(key) === entry) proxies.delete(key);
				};
				void process.exited.then(forget, forget);
				return credentials;
			})();
			pending.set(key, opening);
			try {
				return await opening;
			} finally {
				pending.delete(key);
			}
		};
		self.open(
			async () => {
				engine = new BrowserEngine(join(runtime.value.dataDir, browserPlugin.name), chromium);
				return engine;
			},
			async (opened) => {
				installer.stop();
				await Promise.all(
					[...proxies.values()].map(({ proxy, timer }) => {
						clearTimeout(timer);
						return proxy.close();
					}),
				);
				proxies.clear();
				await opened.close();
			},
		);
	});
	host.serve(
		Browser,
		({ session }, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			return {
				run: async ({ conversation, command }, ctx) => {
					const scope = await browserScope(things, session, conversation, ctx);
					if (!engine) throw invalid("args", "Browser is not ready");
					try {
						if (command.action === "install") {
							if (scope.agent) throw new Error("Only the owner can install Chromium.");
							installer.start();
							return JSON.stringify({ installation: installer.required });
						}
						const installation = installer.required;
						if (installation) return JSON.stringify({ installation });
						if (scope.machine && (command.action === "upload" || command.action === "download"))
							throw new Error("File transfers are not supported for remote browser sessions.");
						await cleanup?.(scope);
						const proxy = scope.machine ? await proxyFor?.(scope, things, ctx) : undefined;
						if (scope.machine && !proxy) throw new Error("Remote browser proxy is not ready.");
						return JSON.stringify(await engine.run(scope, command, proxy));
					} catch (error) {
						if (isChordError(error)) throw error;
						const reason = error instanceof Error ? error.message : "Browser action failed";
						throw invalid("args", reason, { message: messages.message("error", reason) });
					}
				},
			};
		},
		{
			admit: ({ session }, principal, self) => {
				const answers = givesTo(self, session, callerOfPrincipal(principal));
				return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? present : absent));
			},
		},
	);
});
