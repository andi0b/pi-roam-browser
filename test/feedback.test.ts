import assert from "node:assert/strict";
import { it } from "node:test";
import { str } from "@earendil-works/pi-roam/v1";
import { defineMentionType, mentionPart } from "@earendil-works/pi-roam/v1/mentions";
import { feedback } from "../feedback.ts";

const note = {
	url: "https://example.org/",
	viewport: { width: 800, height: 600 },
	region: { x: 4, y: 8, width: 300, height: 50 },
	comment: "Use a narrower heading",
	element: "h1",
	styles: { color: "red" },
	screenshot: "/9j/",
};

it("pairs each comment with its own image attachment, not inline base64", async () => {
	const images = defineMentionType("test.image", str());
	const files: string[] = [];
	const parts = await feedback(
		[note, { ...note, comment: "Adjust the color", screenshot: "/9j/AA==" }],
		"Review both",
		{
			async upload(file) {
				assert.equal(file.type, "image/jpeg");
				files.push(Buffer.from(await file.arrayBuffer()).toString("base64"));
				return { kind: "landed", mention: mentionPart(images, file.name, file.name) };
			},
		},
	);
	assert.deepEqual(files, ["/9j/", "/9j/AA=="]);
	assert.equal(parts[0], "Review both");
	assert.match(String(parts[1]), /1\. Use a narrower heading/);
	assert.match(String(parts[1]), /"element":"h1"/);
	assert.match(String(parts[1]), /"color":"red"/);
	assert.match(String(parts[3]), /2\. Adjust the color/);
	assert.doesNotMatch(JSON.stringify(parts), /\/9j\//);
	assert.deepEqual(parts[2], mentionPart(images, "browser-1.jpg", "browser-1.jpg"));
	assert.deepEqual(parts[4], mentionPart(images, "browser-2.jpg", "browser-2.jpg"));
});

it("does not silently submit feedback without its screenshot", async () => {
	await assert.rejects(
		feedback([note], "", {
			async upload() {
				return { kind: "failed", why: "Attachment rejected" };
			},
		}),
		/Attachment rejected/,
	);
});
