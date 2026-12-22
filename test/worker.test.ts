import assert from "node:assert/strict";
import { it } from "node:test";
import { awaitWithContext, BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Shows } from "@earendil-works/pi-roam/v1/worker/harness";
import { localServer, pluginRoot } from "./plugin-root.ts";

it("runs browser tools through code mode, shows the conversation's pane and returns a JPEG to the agent", async (t) => {
	const root = await pluginRoot(t);
	const server = await testServer({ ...localServer, plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const machine = await server.host.root(async (ctx) => {
			const device = await ctx.get(OneThing, { kind: ThisDevice.name });
			return ids.thing(await until(device.thing, (id) => id !== "", within("This device", ctx)), ThisDevice);
		}, context);
		const harness = await testHarness(
			server,
			{ plugins: [root], location: { machine, folder: ids.folder(server.home) } },
			context,
		);
		try {
			await harness.host.root(async (ctx) => {
				const shown = Promise.withResolvers<unknown>();
				await (await ctx.get(Shows, {})).shownPart.on(({ value }) => shown.resolve(value), ctx);
				const code = `
					await tools.rolandkakonyi__browser__tools__navigate({url: "about:blank"});
					await tools.rolandkakonyi__browser__tools__evaluate({script: 'document.body.innerHTML = "<input id=name>"'});
					await tools.rolandkakonyi__browser__tools__fill({selector: "#name", text: "Pi"});
					const {active} = await tools.rolandkakonyi__browser__tools__tabs({});
					await tools.rolandkakonyi__browser__tools__new({});
					await tools.rolandkakonyi__browser__tools__select({tab: active});
					const value = await tools.rolandkakonyi__browser__tools__evaluate({
						script: 'Promise.resolve(document.querySelector("#name").value)'
					});
					const shot = await tools.rolandkakonyi__browser__tools__screenshot({});
					image(shot);
					return {value, type: shot.type, mime: shot.mimeType, prefix: shot.data.slice(0,4)};
				`;
				harness.respond([
					fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
					fauxAssistantMessage([fauxText("ok")]),
				]);
				assert.equal((await harness.ask("Fill in the name and show the result", context)).status, "done");
				const result = harness.results().find((entry) => entry.tool === "codemode");
				assert.ok(result);
				assert.equal(result.isError, false, result.text);
				assert.deepEqual(JSON.parse(result.text.slice(result.text.indexOf("{"))), {
					value: "Pi",
					type: "image",
					mime: "image/jpeg",
					prefix: "/9j/",
				});
				assert.deepEqual(await awaitWithContext(shown.promise, within("Browser pane", ctx)), {
					part: "rolandkakonyi.browser.pane",
					value: ROOT_CONVERSATION,
				});
			}, context);
			assert.deepEqual([harness.errors, server.errors], [[], []]);
		} finally {
			await harness.close(context);
		}
	} finally {
		await server.close(context);
	}
});
