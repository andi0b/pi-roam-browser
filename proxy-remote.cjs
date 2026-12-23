// Run with Node on the destination machine. stdout is reserved for protocol frames.
const net = require("node:net");
const readline = require("node:readline");
const sockets = new Map();
const MAX_CONNECTIONS = 128;
const MAX_FRAME = 128 * 1024;
const unacked = new Map();
let sequence = 0,
	outstanding = 0,
	paused = false;
function windowUpdate() {
	if (!paused && outstanding >= 512 * 1024) {
		paused = true;
		for (const s of sockets.values()) s.pause();
	} else if (paused && outstanding < 256 * 1024) {
		paused = false;
		for (const s of sockets.values()) s.resume();
	}
}
function sendData(id, data) {
	if (unacked.size >= 512 || outstanding + data.length > 1024 * 1024) process.exit(1);
	const q = ++sequence;
	unacked.set(q, data.length);
	outstanding += data.length;
	send({ t: "data", id, q, data: data.toString("base64") });
	windowUpdate();
}
function send(frame) {
	if (process.stdout.writableLength > 4 * 1024 * 1024) process.exit(1);
	process.stdout.write(`${JSON.stringify(frame)}\n`);
}
function drop(id) {
	const s = sockets.get(id);
	if (s) {
		sockets.delete(id);
		s.destroy();
	}
}
const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", (line) => {
	if (line.length > MAX_FRAME) {
		process.exitCode = 1;
		lines.close();
		process.stdin.destroy();
		return;
	}
	let m;
	try {
		m = JSON.parse(line);
	} catch {
		return;
	}
	if (m.t === "ack" && Number.isSafeInteger(m.q)) {
		const n = unacked.get(m.q);
		if (n !== undefined) {
			unacked.delete(m.q);
			outstanding -= n;
			windowUpdate();
		}
		return;
	}
	if (!Number.isSafeInteger(m.id) || m.id < 1) return;
	if (m.t === "open") {
		if (Number.isSafeInteger(m.q)) send({ t: "ack", q: m.q });
		if (
			sockets.has(m.id) ||
			sockets.size >= MAX_CONNECTIONS ||
			typeof m.host !== "string" ||
			m.host.length > 253 ||
			!Number.isInteger(m.port) ||
			m.port < 1 ||
			m.port > 65535
		) {
			send({ t: "error", id: m.id });
			return;
		}
		const s = net.createConnection({ host: m.host, port: m.port });
		sockets.set(m.id, s);
		if (paused) s.pause();
		s.on("connect", () => send({ t: "open", id: m.id }));
		s.on("data", (data) => {
			for (let i = 0; i < data.length; i += 32768) sendData(m.id, data.subarray(i, i + 32768));
		});
		s.on("error", () => send({ t: "error", id: m.id }));
		s.on("close", () => {
			if (sockets.get(m.id) === s) {
				sockets.delete(m.id);
				send({ t: "close", id: m.id });
			}
		});
	} else if (m.t === "data") {
		const s = sockets.get(m.id);
		if (!Number.isSafeInteger(m.q) || typeof m.data !== "string" || m.data.length > 43692) return;
		const ack = () => send({ t: "ack", q: m.q });
		if (!s || s.destroyed) ack();
		else if (s.writableLength > 1024 * 1024) {
			drop(m.id);
			send({ t: "error", id: m.id });
			ack();
		} else s.write(Buffer.from(m.data, "base64"), ack);
	} else if (m.t === "close") drop(m.id);
});
lines.on("close", () => {
	for (const id of sockets.keys()) drop(id);
});
process.stdout.on("error", () => process.exit(1));
