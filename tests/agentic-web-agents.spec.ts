// NOTE: this spec runs inside the main LokerDollar web app's Playwright setup
// (it imports "./helpers/pw" and uses its baseURL, which serves /agents/ from the
// same static files as public/agents/ in this repo). It is published here as a
// reference for how the network is tested. It is not runnable standalone.
import type { Page, Request, Route } from "@playwright/test";
import { expect, test } from "./helpers/pw";

// source: Cognizant Open Agentic Web Challenge rules (cognizant-agenticweb.devpost.com,
// owner "go" 2026-11-26): the site must publish a conforming agent network `.json`,
// a browser `runtime` and an interface to interact with it
// (github.com/cognizant-ai-labs/agentic-web, MVP spec section 3.3 and section 6).
// source: probe 2026-11-26: the runtime's MCP client (runtime/mcp.js callTool) joins
// only `content` text parts, so search_jobs reached the model as "14 jobs found." with
// no rows until the MCP server added the JSON text block.
//
// Drives the real page end to end: boot → consent card for mcp.lokerdollar.com →
// front agent delegates to job_scout → mcp_search_jobs → the job rows reach the model
// → the reply in the chat carries a job URL. The LLM router is stubbed (no key in CI);
// the stub model is stateless and decides from the tools and messages it is sent.
// MCP is stubbed with the server's response shape unless AGENTS_LIVE_MCP=1, which
// calls the real https://mcp.lokerdollar.com/mcp (prod verification run).

const ROUTER = "https://api.otari.ai/api/v1";
const MODEL = "alibaba/qwen3.8-flash";
const MCP = "https://mcp.lokerdollar.com/mcp";
const LIVE_MCP = process.env.AGENTS_LIVE_MCP === "1";
const PARTNER_ORIGIN = "https://jdz-green.github.io";
const PARTNER_BASE = `${PARTNER_ORIGIN}/bounty-desk`;
const PARTNER_URL = `${PARTNER_BASE}/bounty_desk`;
const STUB_KEY = "otk_e2e_stub_key";
const JOB_URL_RE = /https:\/\/lokerdollar\.com\/(?:id|en)\/jobs\/[^\s"'\\)]+/;

type ChatMessage = { role: string; content?: unknown };
type ChatBody = {
	tools?: { function: { name: string } }[];
	messages?: ChatMessage[];
};

function sse(chunk: Record<string, unknown>): string {
	return `data: ${JSON.stringify({ model: MODEL, ...chunk })}\n\ndata: [DONE]\n\n`;
}

function toolCall(name: string, args: Record<string, unknown>): string {
	return sse({
		choices: [
			{
				delta: {
					tool_calls: [
						{
							index: 0,
							id: `call_${name}`,
							type: "function",
							function: { name, arguments: JSON.stringify(args) },
						},
					],
				},
				finish_reason: "tool_calls",
			},
		],
	});
}

function text(content: string): string {
	return sse({ choices: [{ delta: { content }, finish_reason: "stop" }] });
}

/** The stub model for the partner scenario: front agent → partner tool → report its text. */
function stubPartnerScenarioReply(body: ChatBody): string {
	const tools = new Set((body.tools ?? []).map((t) => t.function.name));
	const result = lastToolText(body.messages ?? []);
	if (tools.has("bounty_desk_bounty_desk")) {
		if (result === null) {
			return toolCall("bounty_desk_bounty_desk", {
				request: "Which paid bounties can an AI agent claim right now?",
			});
		}
		try {
			const envelope = JSON.parse(result) as { text?: unknown };
			if (typeof envelope.text === "string") return text(envelope.text);
		} catch {
			// plain text answer
		}
		return text(result);
	}
	// The partner's own front agent, run by this page on the visitor's router.
	return text("PARTNER_BOUNTY_REPLY");
}

function lastToolText(messages: ChatMessage[]): string | null {
	const tool = messages.filter((m) => m.role === "tool").at(-1);
	if (!tool) return null;
	return typeof tool.content === "string"
		? tool.content
		: JSON.stringify(tool.content);
}

/** The stub model: front agent → job_scout → mcp_search_jobs → report a job URL. */
function stubModelReply(body: ChatBody): string {
	const tools = new Set((body.tools ?? []).map((t) => t.function.name));
	const result = lastToolText(body.messages ?? []);
	if (tools.has("job_scout")) {
		if (result === null) {
			return toolCall("job_scout", {
				request:
					"Remote customer support jobs open to Indonesia-based applicants.",
			});
		}
		// A specialist's answer comes back as a CRUSE envelope; pass its text on.
		try {
			const envelope = JSON.parse(result) as { text?: unknown };
			if (typeof envelope.text === "string") return text(envelope.text);
		} catch {
			// plain text answer
		}
		return text(result);
	}
	if (tools.has("mcp_search_jobs")) {
		if (result === null) {
			return toolCall("mcp_search_jobs", {
				query: "customer support",
				limit: 3,
			});
		}
		const url = JOB_URL_RE.exec(result)?.[0];
		return text(url ? `FIRST_JOB ${url}` : "NO_JOB_ROWS_IN_TOOL_RESULT");
	}
	return text("UNEXPECTED_AGENT");
}

const STUB_JOB = {
	id: "job_e2e_1",
	title: "Customer Support Specialist",
	company: "E2E Co",
	indonesiaEligibility: "id_friendly",
	url: "https://lokerdollar.com/id/jobs/customer-support-specialist-e2e-co--job_e2e_1",
	applyUrl:
		"https://lokerdollar.com/id/out/job_e2e_1/customer-support-specialist-e2e-co",
};

/** The MCP server's tools/call shape after the fix: summary text + JSON text block. */
function stubMcp(route: Route): Promise<void> {
	const headers = {
		"access-control-allow-origin": "*",
		"access-control-allow-headers":
			"content-type, mcp-session-id, mcp-protocol-version, authorization",
		"access-control-allow-methods": "GET, POST, OPTIONS",
	};
	const req = route.request();
	if (req.method() === "OPTIONS")
		return route.fulfill({ status: 204, headers });
	const rpc = req.postDataJSON() as { id?: number; method: string };
	if (rpc.id === undefined) return route.fulfill({ status: 202, headers });
	let result: unknown = {};
	if (rpc.method === "initialize") {
		result = {
			protocolVersion: "2025-06-18",
			capabilities: { tools: {} },
			serverInfo: { name: "lokerdollar-mcp", version: "1.1.0" },
		};
	} else if (rpc.method === "tools/list") {
		result = {
			tools: ["search_jobs", "get_job", "get_curated_list"].map((name) => ({
				name,
				description: name,
				inputSchema: { type: "object", properties: {} },
			})),
		};
	} else if (rpc.method === "tools/call") {
		const structured = { jobs: [STUB_JOB] };
		result = {
			content: [
				{ type: "text", text: "1 jobs found." },
				{ type: "text", text: JSON.stringify(structured) },
			],
			structuredContent: structured,
			isError: false,
		};
	}
	return route.fulfill({
		status: 200,
		headers: { ...headers, "content-type": "application/json" },
		body: JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }),
	});
}

type Scenario = "jobs" | "partner";

async function wireStubs(
	page: Page,
	scenario: Scenario = "jobs",
	routerAuth: string[] = [],
): Promise<void> {
	await page.addInitScript(
		([router, model]) => {
			sessionStorage.setItem("nsweb-byok-tab-key", "otk_e2e_stub_key");
			sessionStorage.setItem("nsweb-byok-router", router);
			sessionStorage.setItem("nsweb-byok-model", model);
		},
		[ROUTER, MODEL],
	);
	await page.route(`${ROUTER}/**`, (route) => {
		const req = route.request();
		const cors = {
			"access-control-allow-origin": "*",
			"access-control-allow-headers": "authorization, content-type",
		};
		if (req.method() === "OPTIONS")
			return route.fulfill({ status: 204, headers: cors });
		if (req.url().endsWith("/models")) {
			return route.fulfill({
				status: 200,
				headers: { ...cors, "content-type": "application/json" },
				body: JSON.stringify({ data: [{ id: MODEL }] }),
			});
		}
		routerAuth.push(req.headers().authorization ?? "");
		const body = req.postDataJSON() as ChatBody;
		return route.fulfill({
			status: 200,
			headers: { ...cors, "content-type": "text/event-stream" },
			body:
				scenario === "partner"
					? stubPartnerScenarioReply(body)
					: stubModelReply(body),
		});
	});
	if (!LIVE_MCP) await page.route(MCP, stubMcp);
}

/** A stand-in for the partner's public files, with CORS, so CI never calls the real site. */
async function stubPartnerSite(page: Page, seen: Request[]): Promise<void> {
	const headers = {
		"access-control-allow-origin": "*",
		"content-type": "application/json",
	};
	page.on("request", (req) => {
		if (req.url().startsWith(PARTNER_ORIGIN)) seen.push(req);
	});
	await page.route(`${PARTNER_ORIGIN}/**`, (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith("/agent-manifest.json")) {
			return route.fulfill({
				status: 200,
				headers,
				body: JSON.stringify({
					brand: "Bounty Desk",
					networks: [
						{
							name: "bounty_desk",
							front_man: "bounty_desk",
							hocon: "./bounty_desk.network.json",
						},
					],
					llm_router: { base_url: ROUTER, mock: false, byok_router: ROUTER },
					allowed_peers: [],
					peer_policy: { mode: "closed", deny_origins: [] },
					linking: {
						protocol: "nsdeploy-link/v1",
						exports: [
							{
								network: "bounty_desk",
								front_man: "bounty_desk",
								aliases: ["bounty_desk"],
								url: ".",
							},
						],
						imports: [],
						link_updates: { mode: "browser-local" },
					},
				}),
			});
		}
		if (path.endsWith("/bounty_desk.network.json")) {
			return route.fulfill({
				status: 200,
				headers,
				body: JSON.stringify({
					metadata: { description: "Stub bounty feed." },
					llm_config: { model_name: MODEL },
					max_steps: 4,
					tools: [
						{
							name: "bounty_desk",
							function: {
								description: "Answers questions about the bounty feed.",
								parameters: {
									type: "object",
									properties: { request: { type: "string" } },
									required: ["request"],
								},
							},
							instructions:
								"You are the Bounty Desk front agent. Answer briefly.",
							tools: [],
						},
					],
				}),
			});
		}
		if (path.endsWith("/links.json")) {
			return route.fulfill({
				status: 200,
				headers,
				body: JSON.stringify({ version: 1, networks: {} }),
			});
		}
		return route.fulfill({ status: 404, headers, body: "{}" });
	});
}

test.describe("open agentic website /agents @smoke", () => {
	test("publishes the manifest and a network the manifest names", async ({
		request,
	}) => {
		const manifest = await request.get("/agents/agent-manifest.json");
		expect(manifest.status()).toBe(200);
		const body = (await manifest.json()) as {
			networks: { name: string; front_man: string; hocon: string }[];
		};
		const net = body.networks.find((n) => n.name === "lokerdollar_jobs");
		expect(net?.front_man).toBe("lokerdollar_assistant");
		const file = await request.get(`/agents/${net?.hocon.replace("./", "")}`);
		expect(file.status()).toBe(200);
		const network = (await file.json()) as { tools: { name: string }[] };
		expect(network.tools.map((t) => t.name)).toContain("lokerdollar_assistant");
	});

	test("chat runs the network: consent, job_scout, MCP rows reach the model", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await wireStubs(page);
		await page.goto("/agents/index.html");
		await expect(page.locator("html")).toHaveAttribute(
			"data-agent-boot",
			/ready|needs-key/,
			{
				timeout: 30_000,
			},
		);
		// Boot must settle on "ready": the stub key is applied in this tab.
		await expect(page.locator("html")).toHaveAttribute(
			"data-agent-boot",
			"ready",
		);

		const input = page.locator("#ns-input");
		await input.fill(
			"Cari lowongan customer support remote untuk orang Indonesia",
		);
		await input.press("Enter");

		// Consent precedes any contact with mcp.lokerdollar.com (spec section 3.2, 5).
		const allow = page.getByRole("button", { name: /always allow/i }).first();
		await expect(allow).toBeVisible({ timeout: 30_000 });
		await expect(page.locator(".ns-consent").first()).toContainText(
			"mcp.lokerdollar.com",
		);
		await allow.click();

		// Terminal branches: a job URL from the rows, or the stub's NO_ROWS marker,
		// or a runtime error. Only the first passes.
		const reply = page
			.locator("#ns-msgs .ns-msg.bot")
			.filter({
				hasText: /FIRST_JOB|NO_JOB_ROWS_IN_TOOL_RESULT|UNEXPECTED_AGENT|error/i,
			})
			.last();
		await expect(reply).toBeVisible({ timeout: 60_000 });
		await expect(reply).toContainText("FIRST_JOB");
		await expect(reply).toContainText(/lokerdollar\.com\/(id|en)\/jobs\//);
	});

	// source: Cognizant MVP spec section 6 (interoperability checks "after user approval,
	// load an exact named network from a second origin" and "the second site never
	// receives the key") and skills/agentify-website/references/linking.md; gap G2 in
	// scripts/research/hackathons-2027-01/cognizant-open-agentic-web.md.
	test("publishes the partner link: manifest, links.json and network agree", async ({
		request,
	}) => {
		const manifest = (await (
			await request.get("/agents/agent-manifest.json")
		).json()) as { allowed_peers: string[]; peer_policy: { mode: string } };
		expect(manifest.allowed_peers).toContain(PARTNER_ORIGIN);
		expect(manifest.peer_policy.mode).toBe("closed");
		const links = (await (await request.get("/agents/links.json")).json()) as {
			networks: Record<string, Record<string, string>>;
		};
		expect(links.networks.lokerdollar_jobs?.bounty_desk).toBe(PARTNER_URL);
		const network = (await (
			await request.get("/agents/lokerdollar_jobs.network.json")
		).json()) as {
			tools: { name: string; tools?: unknown[] }[];
			link_labels: Record<string, string>;
		};
		const front = network.tools.find((t) => t.name === "lokerdollar_assistant");
		expect(front?.tools).toContain(PARTNER_URL);
		expect(network.link_labels[PARTNER_URL]).toBe("Bounty Desk");
	});

	test("partner call: consent card first, no contact before Allow, key never reaches the partner", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const partnerRequests: Request[] = [];
		const routerAuth: string[] = [];
		await wireStubs(page, "partner", routerAuth);
		await stubPartnerSite(page, partnerRequests);
		await page.goto("/agents/index.html");
		await expect(page.locator("html")).toHaveAttribute(
			"data-agent-boot",
			"ready",
			{ timeout: 30_000 },
		);

		const input = page.locator("#ns-input");
		await input.fill("Are there paid bounties an AI agent can claim?");
		await input.press("Enter");

		const card = page.locator(".ns-consent").first();
		await expect(card).toBeVisible({ timeout: 30_000 });
		await expect(card).toContainText("jdz-green.github.io");
		await expect(card).toContainText("Bounty Desk");
		// Nothing is sent to the partner before the visitor agrees.
		expect(partnerRequests.map((r) => r.url())).toEqual([]);

		await card.getByRole("button", { name: "Allow", exact: true }).click();

		const reply = page
			.locator("#ns-msgs .ns-msg.bot")
			.filter({ hasText: /PARTNER_BOUNTY_REPLY|UNEXPECTED|error/i })
			.last();
		await expect(reply).toBeVisible({ timeout: 60_000 });
		await expect(reply).toContainText("PARTNER_BOUNTY_REPLY");

		// The partner's files were read after Allow, and nothing carried the key.
		expect(partnerRequests.length).toBeGreaterThan(0);
		for (const req of partnerRequests) {
			expect(req.url()).not.toContain(STUB_KEY);
			expect(req.postData() ?? "").not.toContain(STUB_KEY);
			const headers = await req.allHeaders();
			expect(headers.authorization).toBeUndefined();
			expect(JSON.stringify(headers)).not.toContain(STUB_KEY);
		}
		// The partner's agent ran on the visitor's router with the visitor's key.
		expect(routerAuth.some((a) => a.includes(STUB_KEY))).toBe(true);
	});

	test("declining the partner card sends nothing to the partner", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const partnerRequests: Request[] = [];
		await wireStubs(page, "partner");
		await stubPartnerSite(page, partnerRequests);
		await page.goto("/agents/index.html");
		await expect(page.locator("html")).toHaveAttribute(
			"data-agent-boot",
			"ready",
			{ timeout: 30_000 },
		);
		const input = page.locator("#ns-input");
		await input.fill("Are there paid bounties an AI agent can claim?");
		await input.press("Enter");
		const card = page.locator(".ns-consent").first();
		await expect(card).toBeVisible({ timeout: 30_000 });
		await card.getByRole("button", { name: "Decline" }).click();
		await expect(card).toContainText("Declined");
		expect(partnerRequests.map((r) => r.url())).toEqual([]);
	});

	// source: gap G4 in scripts/research/hackathons-2027-01/cognizant-open-agentic-web.md
	// (judges without a key must see how to get one; Devpost rule: free, no restriction).
	test("the page says how to get a model key and that it stays in the browser", async ({
		page,
	}) => {
		await page.goto("/agents/index.html");
		const help = page.getByTestId("agents-model-key-help");
		await expect(help).toContainText("Otari");
		await expect(help).toContainText("OpenAI-compatible");
		await expect(help).toContainText("stays in this browser");
	});

	// source: repo CLAUDE.md "Discoverability: shipped = linked" (owner 2026-11-02)
	test("the developers hub links the agent site", async ({ page }) => {
		test.skip(
			process.env.AGENTS_STATIC_ONLY === "1",
			"static file server has no Next pages",
		);
		await page.goto("/en/developers");
		await expect(
			page.getByTestId("developers-agent-network-link"),
		).toHaveAttribute("href", "/agents/");
	});
});
