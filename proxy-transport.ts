import * as net from "node:net";

/** A process with stdout subscribed before the helper can emit protocol frames. */
export interface ProxyRemoteProcess {
	write(data: string): void | Promise<void>;
	close(): void | Promise<void>;
	exited: Promise<unknown>;
	onStdout(callback: (data: string | Uint8Array) => void): undefined | (() => void);
}
export interface ProxyOptions {
	host?: string;
	port?: number;
	maxConnections?: number;
	maxHeaderBytes?: number;
	username?: string;
	password?: string;
}
export interface LocalProxy {
	host: string;
	port: number;
	url: string;
	close(): Promise<void>;
}

/** Start a local HTTP/CONNECT proxy. Run proxy-remote.cjs with Node at the destination.
 * Hostnames (including localhost) are resolved on the destination, not locally. */
export async function startStdioHttpProxy(remote: ProxyRemoteProcess, options: ProxyOptions = {}): Promise<LocalProxy> {
	const host = options.host ?? "127.0.0.1";
	const max = options.maxConnections ?? 128;
	const maxHeader = options.maxHeaderBytes ?? 32768;
	const clients = new Map<number, net.Socket>();
	let next = 1,
		ended = false,
		input = "";
	const unacked = new Map<number, number>();
	let sequence = 0,
		outstanding = 0,
		paused = false;
	const updateWindow = () => {
		if (!paused && outstanding >= 512 * 1024) {
			paused = true;
			for (const s of clients.values()) s.pause();
		} else if (paused && outstanding < 256 * 1024) {
			paused = false;
			for (const s of clients.values()) s.resume();
		}
	};
	let writeChain = Promise.resolve(),
		queuedBytes = 0;
	const send = (frame: object) => {
		if (ended) return;
		const line = `${JSON.stringify(frame)}\n`;
		queuedBytes += Buffer.byteLength(line);
		if (queuedBytes > 4 * 1024 * 1024) {
			shutdown();
			return;
		}
		writeChain = writeChain
			.then(() => remote.write(line))
			.then(() => {
				queuedBytes -= Buffer.byteLength(line);
			})
			.catch(() => {
				shutdown();
			});
	};
	const sendTracked = (frame: object, size: number) => {
		if (ended) return;
		if (unacked.size >= 512 || outstanding + size > 1024 * 1024) {
			shutdown();
			void Promise.resolve(remote.close()).catch(() => {});
			return;
		}
		const q = ++sequence;
		unacked.set(q, size);
		outstanding += size;
		send({ ...frame, q });
		updateWindow();
	};
	const server = net.createServer((socket) => {
		if (ended || clients.size >= max) {
			socket.destroy();
			return;
		}
		const id = next++;
		clients.set(id, socket);
		if (paused) socket.pause();
		let header = Buffer.alloc(0),
			ready = false,
			opened = false,
			pending = Buffer.alloc(0);
		const timer = setTimeout(() => socket.destroy(), 15000);
		socket.on("error", () => {});
		socket.on("close", () => {
			clearTimeout(timer);
			clients.delete(id);
			if (ready) send({ t: "close", id });
		});
		const forward = (data: Buffer) => {
			for (let i = 0; i < data.length; i += 32768)
				sendTracked(
					{ t: "data", id, data: data.subarray(i, i + 32768).toString("base64") },
					Math.min(32768, data.length - i),
				);
		};
		socket.on("data", (data) => {
			if (ready) {
				if (opened) forward(data);
				else {
					pending = Buffer.concat([pending, data]);
					if (pending.length > 1024 * 1024) socket.destroy();
				}
				return;
			}
			header = Buffer.concat([header, data]);
			const end = header.indexOf("\r\n\r\n");
			if (end < 0) {
				if (header.length > maxHeader) socket.destroy();
				return;
			}
			if (end > maxHeader) {
				socket.destroy();
				return;
			}
			const lines = header.subarray(0, end).toString("latin1").split("\r\n");
			if (options.username !== undefined) {
				const auth = lines
					.find((x) => /^proxy-authorization:/i.test(x))
					?.slice("proxy-authorization:".length)
					.trim();
				const expected = `Basic ${Buffer.from(`${options.username}:${options.password ?? ""}`).toString("base64")}`;
				if (auth !== expected) {
					socket.end(
						'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="local proxy"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
					);
					return;
				}
			}
			const match = /^(CONNECT|[A-Z]+) ([^ ]+) HTTP\/1\.[01]$/.exec(lines.shift() ?? "");
			if (!match) {
				socket.destroy();
				return;
			}
			let target: URL;
			try {
				target = new URL(match[1] === "CONNECT" ? `http://${match[2]}` : match[2]);
				if (target.protocol !== "http:" || target.username || target.password || !target.hostname)
					throw new Error();
			} catch {
				socket.destroy();
				return;
			}
			const port = target.port ? Number(target.port) : match[1] === "CONNECT" ? 443 : 80;
			if (!Number.isInteger(port) || port < 1 || port > 65535) {
				socket.destroy();
				return;
			}
			const isConnect = match[1] === "CONNECT";
			const upgrade =
				lines.some((x) => /^upgrade:/i.test(x)) && lines.some((x) => /^connection:.*\bupgrade\b/i.test(x));
			const initial = isConnect
				? Buffer.alloc(0)
				: Buffer.from(
						`${match[1]} ${target.pathname}${target.search} HTTP/1.1\r\n${lines.filter((x) => !/^(proxy-connection|proxy-authorization|connection):/i.test(x)).join("\r\n")}\r\nConnection: ${upgrade ? "Upgrade" : "close"}\r\n\r\n`,
						"latin1",
					);
			pending = Buffer.concat([initial, header.subarray(end + 4)]);
			header = Buffer.alloc(0);
			ready = true;
			socket.once("proxy-open", () => {
				clearTimeout(timer);
				opened = true;
				if (isConnect) socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
				forward(pending);
				pending = Buffer.alloc(0);
			});
			sendTracked({ t: "open", id, host: target.hostname.replace(/^\[|\]$/g, ""), port }, 1);
		});
	});
	function shutdown() {
		if (ended) return;
		ended = true;
		for (const s of clients.values()) s.destroy();
		clients.clear();
		server.close();
	}
	const unsubscribe = remote.onStdout((data) => {
		if (ended) return;
		input += typeof data === "string" ? data : Buffer.from(data).toString("utf8");
		if (input.length > 1024 * 1024) {
			shutdown();
			return;
		}
		while (true) {
			const pos = input.indexOf("\n");
			if (pos < 0) break;
			const line = input.slice(0, pos);
			input = input.slice(pos + 1);
			let m: { t: string; id: number; data?: string; q?: number };
			try {
				m = JSON.parse(line);
			} catch {
				shutdown();
				return;
			}
			if (m.t === "ack" && Number.isSafeInteger(m.q)) {
				const size = unacked.get(m.q as number);
				if (size !== undefined) {
					unacked.delete(m.q as number);
					outstanding -= size;
					updateWindow();
				}
				continue;
			}
			const s = clients.get(m.id);
			if (m.t === "data" && Number.isSafeInteger(m.q) && typeof m.data === "string" && m.data.length <= 43692) {
				const ack = () => send({ t: "ack", q: m.q });
				if (!s || s.destroyed) ack();
				else if (s.writableLength > 1024 * 1024) {
					s.destroy();
					ack();
				} else s.write(Buffer.from(m.data, "base64"), ack);
				continue;
			}
			if (!s) continue;
			if (m.t === "open") s.emit("proxy-open");
			else if (m.t === "close") s.end();
			else if (m.t === "error") s.destroy();
		}
	});
	void remote.exited.then(shutdown, shutdown);
	try {
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(options.port ?? 0, host, () => {
				server.removeListener("error", reject);
				resolve();
			});
		});
	} catch (e) {
		shutdown();
		if (typeof unsubscribe === "function") unsubscribe();
		await remote.close();
		throw e;
	}
	if (ended) {
		server.close();
		throw new Error("Remote proxy process exited before listening");
	}
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Proxy failed to listen");
	return {
		host,
		port: address.port,
		url: `http://${host.includes(":") ? `[${host}]` : host}:${address.port}`,
		async close() {
			shutdown();
			if (typeof unsubscribe === "function") unsubscribe();
			await remote.close();
		},
	};
}
