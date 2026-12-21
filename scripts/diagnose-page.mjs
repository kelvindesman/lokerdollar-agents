// Opens the live page in the runner's installed Google Chrome (headless, with the
// "Headless" word removed from the user agent) and prints console messages, page
// errors, failed requests and every /agents/ response. Used to debug why the page
// does not boot in the sponsor's conformance check. Run in CI (needs playwright).
import { chromium } from "playwright";

const url = process.argv[2] ?? "https://lokerdollar.com/agents/";
const browser = await chromium.launch({ channel: "chrome" });
const probe = await browser.newPage();
const ua = (await probe.evaluate(() => navigator.userAgent)).replace("HeadlessChrome", "Chrome");
await probe.close();
console.log("user agent:", ua);
const page = await browser.newPage({ userAgent: ua });
page.on("console", (m) => console.log(`console.${m.type()}: ${m.text()}`));
page.on("pageerror", (e) => console.log(`pageerror: ${e.message}`));
page.on("requestfailed", (r) => console.log(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
page.on("response", async (r) => {
  if (r.status() >= 300 || r.url().includes("/agents/")) console.log(`response ${r.status()}: ${r.url()}`);
  if (r.status() === 403) {
    const h = r.headers();
    console.log("  403 headers:", JSON.stringify({ server: h.server, "cf-mitigated": h["cf-mitigated"], "content-type": h["content-type"], "cf-ray": h["cf-ray"], "cf-cache-status": h["cf-cache-status"] }));
    console.log("  403 request headers:", JSON.stringify(await r.request().allHeaders()));
    try { console.log("  403 body:", (await r.text()).slice(0, 300).replace(/\s+/g, " ")); } catch (e) { console.log("  403 body unreadable:", e.message); }
  }
});
await page.goto(url, { waitUntil: "load" });
await page.waitForTimeout(8000);
console.log("data-agent-boot =", await page.evaluate(() => document.documentElement.dataset.agentBoot));
console.log("status text =", await page.locator("#assistant-status").innerText());
await browser.close();
