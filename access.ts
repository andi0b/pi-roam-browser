import {
	type Ctx,
	forbidden,
	idOf,
	NO_THING,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	ShareList,
	type ThingId,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, SessionAccess, type Things, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";
import type { Scope } from "./protocol.ts";

function denied() {
	return forbidden("Browser requires an owner-only session with an accessible working folder.", {
		message: messages.message("denied"),
	});
}

// Private only blocks inheritance, not direct grants or admins. ShareList includes both.
async function checkShares(session: SessionId, thing: ThingId, owner: PersonId, ctx: Ctx<PiRoamPrincipal>) {
	const share = await ctx.get(ShareList, { workspace: session, thing });
	const { rows } = await until(share.list, (value) => value !== undefined, ctx);
	if (!rows.some((row) => row.owner && row.party.kind === "person" && row.party.person === owner)) throw denied();
	for (const { party } of rows) {
		if (party.kind === "person" && party.person === owner) continue;
		if (party.kind === "agent" && party.session === session) continue;
		throw denied();
	}
}

/** Resolve every command from the live session, never from browser or tool arguments. */
export async function browserScope(
	things: Reference<typeof Things>,
	session: SessionId,
	conversation: ConversationKey,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Scope> {
	const principal = ctx.principal;
	if (!principal || principal.kind === "server") throw denied();
	if (principal.kind === "worker" && principal.session !== session) throw denied();
	const owner = await things.owner({}, ctx);
	if (principal.kind === "person" && principal.person !== owner) throw denied();

	const caller = callerKey(principal);
	const access = await ctx.get(SessionAccess, { session, callerKey: caller });
	const answer = await until(access.answer, (value) => value !== undefined, ctx);
	if (!answer?.ticks.includes("read")) throw denied();
	await checkShares(session, NO_THING, owner, ctx);
	await checkShares(session, answer.agentThing, owner, ctx);

	const place = await ctx.get(Workspace, { workspace: session });
	const info = place.info.value;
	if (!info.present || !info.parent) throw denied();
	const parent = await ctx.get(WorkspaceKindOf, { workspace: info.parent });
	if (parent.kind.value === null) throw denied();

	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: answer.agentThing });
	const main = agent.main.value;
	if (main === null) throw denied();
	if (conversation !== main) {
		const { rows } = await until(agent.subagents, (value) => value !== undefined, ctx);
		if (!rows.some((row) => row.conversation === conversation)) throw denied();
	}
	// Settings reflect a move immediately; the worker's most recent report may still name the old folder.
	const { rows } = await until(agent.settings, (value) => value !== undefined, ctx);
	const chosen = (key: ConversationKey) => rows.find((row) => row.conversation === key)?.location;
	const own = chosen(conversation);
	const primary = chosen(main);
	const location = own !== undefined ? own : primary !== undefined ? primary : agent.location.value;
	if (!location) throw denied();
	const machine = await things.answerOf({ workspace: session, thing: location.machine, callerKey: caller }, ctx);
	if (
		!machine ||
		!idOf(Machine, { thing: location.machine, kind: machine.kind, implements: machine.implements }) ||
		!machine.ticks.includes(principal.kind === "worker" ? "work" : "use")
	) {
		throw denied();
	}
	ctx.abortSignal?.throwIfAborted();
	return {
		project: parent.kind.value === Project.name ? info.parent : session,
		conversation: `${session}:${conversation}`,
		folder: location.folder,
		agent: principal.kind === "worker",
		...(machine.kind === ThisDevice.name ? {} : { machine: location.machine }),
	};
}
