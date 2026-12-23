import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import * as http from "node:http";
import * as net from "node:net";
import { test } from "node:test";
import { startStdioHttpProxy } from "../proxy-transport.ts";

test("multiplexes HTTP and CONNECT to destination localhost and cleans up", async () => {
	const server = http.createServer((req, res) => {
		res.end(`hello ${req.url}`);
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const port = (server.address() as net.AddressInfo).port;
	const child = spawn(process.execPath, ["proxy-remote.cjs"], { stdio: ["pipe", "pipe", "inherit"] });
	const exited = new Promise<void>((r) => child.once("exit", () => r()));
	const proxy = await startStdioHttpProxy({
		write: (s) => {
			child.stdin.write(s);
		},
		close: () => {
			child.stdin.end();
		},
		exited,
		onStdout: (cb) => {
			child.stdout.on("data", cb);
			return () => {
				child.stdout.off("data", cb);
			};
		},
	});
	try {
		const get = () =>
			new Promise<string>((resolve, reject) => {
				const req = http.request(
					{
						host: proxy.host,
						port: proxy.port,
						path: `http://127.0.0.1:${port}/path?q=1`,
						headers: { host: `127.0.0.1:${port}` },
					},
					(res) => {
						let text = "";
						res.on("data", (x) => {
							text += x;
						});
						res.on("end", () => resolve(text));
					},
				);
				req.on("error", reject);
				req.end();
			});
		const tunnel = () =>
			new Promise<string>((resolve, reject) => {
				const s = net.connect(proxy.port, proxy.host);
				let text = "";
				let connected = false;
				s.on("connect", () => s.write(`CONNECT 127.0.0.1:${port} HTTP/1.1\r\nHost: localhost\r\n\r\n`));
				s.on("data", (d) => {
					text += d;
					if (!connected && text.includes("\r\n\r\n")) {
						connected = true;
						assert.match(text, /^HTTP\/1.1 200/);
						text = "";
						s.write("GET /tunnel HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
					}
				});
				s.on("end", () => resolve(text));
				s.on("error", reject);
			});
		const [a, b, c] = await Promise.all([get(), get(), tunnel()]);
		assert.equal(a, "hello /path?q=1");
		assert.equal(b, a);
		assert.match(c, /hello \/tunnel/);
	} finally {
		await proxy.close();
		await exited;
		await new Promise<void>((r) => server.close(() => r()));
	}
});

test("requires configured credentials and does not forward them", async () => {
	let auth: string | undefined;
	const server = http.createServer((req, res) => {
		auth = req.headers["proxy-authorization"];
		res.end("ok");
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const port = (server.address() as net.AddressInfo).port;
	const child = spawn(process.execPath, ["proxy-remote.cjs"], { stdio: ["pipe", "pipe", "inherit"] });
	const exited = new Promise<void>((r) => child.once("exit", () => r()));
	const proxy = await startStdioHttpProxy(
		{
			write: (s) => {
				child.stdin.write(s);
			},
			close: () => {
				child.stdin.end();
			},
			exited,
			onStdout: (cb) => {
				child.stdout.on("data", cb);
				return () => {
					child.stdout.off("data", cb);
				};
			},
		},
		{ username: "user", password: "secret" },
	);
	const get = (credentials?: string) =>
		new Promise<number>((resolve, reject) => {
			const req = http.request(
				{
					host: proxy.host,
					port: proxy.port,
					path: `http://127.0.0.1:${port}/`,
					headers: credentials ? { "Proxy-Authorization": credentials } : {},
				},
				(res) => {
					res.resume();
					res.on("end", () => resolve(res.statusCode ?? 0));
				},
			);
			req.on("error", reject);
			req.end();
		});
	try {
		assert.equal(await get(), 407);
		assert.equal(await get(`Basic ${Buffer.from("user:secret").toString("base64")}`), 200);
		assert.equal(auth, undefined);
	} finally {
		await proxy.close();
		await exited;
		await new Promise<void>((r) => server.close(() => r()));
	}
});

test("no remote data acknowledgments bounds fire-and-forget writes", async () => {
	let callback: (data: string | Uint8Array) => void = () => {};
	let bytes = 0;
	let resolveExit: () => void = () => {};
	const exited = new Promise<void>((r) => {
		resolveExit = r;
	});
	const proxy = await startStdioHttpProxy({
		write(line) {
			const frame = JSON.parse(line);
			if (frame.t === "open") {
				queueMicrotask(() => {
					callback(
						`${JSON.stringify({ t: "ack", q: frame.q })}\n${JSON.stringify({ t: "open", id: frame.id })}\n`,
					);
				});
			} else if (frame.t === "data") bytes += Buffer.from(frame.data, "base64").length;
		},
		close() {
			resolveExit();
		},
		exited,
		onStdout(cb) {
			callback = cb;
			return () => {};
		},
	});
	const s = net.connect(proxy.port, proxy.host);
	try {
		await new Promise<void>((resolve, reject) => {
			s.once("connect", resolve);
			s.once("error", reject);
		});
		s.write("CONNECT localhost:1234 HTTP/1.1\r\nHost: localhost\r\n\r\n");
		await new Promise<void>((resolve) => s.once("data", () => resolve()));
		s.write(Buffer.alloc(2 * 1024 * 1024));
		await new Promise((resolve) => setTimeout(resolve, 200));
		assert.ok(bytes >= 512 * 1024, `only ${bytes} bytes forwarded`);
		assert.ok(bytes <= 1024 * 1024, `window exceeded: ${bytes}`);
	} finally {
		s.destroy();
		await proxy.close();
	}
});

test("remote helper pauses its destination without stdout data acknowledgments", async () => {
	const server = net.createServer((s) => {
		s.on("error", () => {});
		s.write(Buffer.alloc(4 * 1024 * 1024));
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const child = spawn(process.execPath, ["proxy-remote.cjs"], { stdio: ["pipe", "pipe", "inherit"] });
	const exited = new Promise<void>((r) => child.once("exit", () => r()));
	let input = "",
		bytes = 0;
	child.stdout.on("data", (chunk) => {
		input += chunk.toString();
		let i = input.indexOf("\n");
		while (i >= 0) {
			const m = JSON.parse(input.slice(0, i));
			input = input.slice(i + 1);
			if (m.t === "data") bytes += Buffer.from(m.data, "base64").length;
			i = input.indexOf("\n");
		}
	});
	child.stdin.write(
		`${JSON.stringify({ t: "open", id: 1, q: 1, host: "127.0.0.1", port: (server.address() as net.AddressInfo).port })}\n`,
	);
	try {
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.ok(bytes >= 512 * 1024, `only ${bytes} bytes forwarded`);
		assert.ok(bytes <= 1024 * 1024, `window exceeded: ${bytes}`);
	} finally {
		child.stdin.end();
		await exited;
		await new Promise<void>((r) => server.close(() => r()));
	}
});
