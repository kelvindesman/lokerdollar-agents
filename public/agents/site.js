// Boots the open agentic web runtime (runtime/, copied unchanged from
// cognizant-ai-labs/agentic-web skills/agentify-website) in #agent-app.
// The network has no site actions: every capability is an MCP tool on
// https://mcp.lokerdollar.com/mcp, so other agent sites run it unchanged.

export class AssistantMount {
  /** First chat message once the visitor has a key. */
  static GREETING =
    "Hi! Ask me for remote jobs open to people in Indonesia, whether a job lets you apply from Indonesia, what a role pays, or how to hire Indonesian talent. You can write in Bahasa Indonesia or English.";

  /**
   * Boot the runtime and report the result in the status line. The page keeps
   * working when boot fails.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      const needsKey =
        !booted.engine.mockLLM &&
        (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      status.textContent = needsKey
        ? "Add your AI provider key in AI model settings below to start. It stays in this browser."
        : "Assistant ready.";
      document.documentElement.dataset.agentBoot = needsKey ? "needs-key" : "ready";
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      status.textContent =
        "The assistant could not load. You can still search jobs on lokerdollar.com.";
      document.documentElement.dataset.agentBoot = "failed";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /** Replace the runtime's first chat message with GREETING. */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  /**
   * Show the runtime's consent card (before any call to mcp.lokerdollar.com),
   * focus it for keyboard and screen reader users, then return focus to the chat.
   *
   * :param info: What the card shows.
   * :return: "allow", "always" or "decline".
   */
  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (title) {
      card.setAttribute("role", "group");
      card.setAttribute("aria-label", title.textContent);
      title.tabIndex = -1;
      title.focus();
    }
    const decision = await answer;
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
    return decision;
  }
}

if (typeof window !== "undefined") {
  await AssistantMount.start();
}
