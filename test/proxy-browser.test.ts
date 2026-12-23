import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import * as http from "node:http";
import type * as net from "node:net";
import { test } from "node:test";
import { chromium } from "playwright";
import { startStdioHttpProxy } from "../proxy-transport.ts";

test("Chromium sends loopback requests through the authenticated proxy", async () => {
	const target = http.createServer((_req, res) => res.end("proxied browser request"));
	await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
	const port = (target.address() as net.AddressInfo).port;
	const child = spawn(process.execPath, ["proxy-remote.cjs"], { stdio: ["pipe", "pipe", "pipe"] });
	const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
	let opens = 0;
	const proxy = await startStdioHttpProxy(
		{
			write(data) {
				if (data.includes('"t":"open"')) opens++;
				child.stdin.write(data);
			},
			close() {
				child.stdin.end();
			},
			exited,
			onStdout(callback) {
				child.stdout.on("data", callback);
				return () => {
					child.stdout.off("data", callback);
				};
			},
		},
		{ username: "test-user", password: "test-secret" },
	);
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch({
			channel: "chromium",
			chromiumSandbox: true,
			proxy: { server: proxy.url, username: "test-user", password: "test-secret" },
			args: ["--proxy-bypass-list=<-loopback>", "--disable-quic"],
		});
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${port}/`, { timeout: 15000 });
		assert.equal(await page.textContent("body"), "proxied browser request");
		assert.ok(opens > 0, "request must pass through the remote helper, not bypass the proxy");
	} finally {
		await browser?.close();
		await proxy.close();
		await exited;
		await new Promise<void>((resolve) => target.close(() => resolve()));
	}
});
