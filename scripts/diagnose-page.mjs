// Opens the live page in headless Chromium and prints console errors, page errors,
// failed requests and non-2xx responses. Used to debug why the page fails to boot
// in the sponsor's conformance check. Run in CI (needs playwright).
import { chromium } from "playwright";

const url = process.argv[2] ?? "https://lokerdollar.com/agents/";
const browser = await chromium.launch();
const page = await browser.newPage();
page.on("console", (m) => console.log(`console.${m.type()}: ${m.text()}`));
page.on("pageerror", (e) => console.log(`pageerror: ${e.message}\n${e.stack ?? ""}`));
page.on("requestfailed", (r) => console.log(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
page.on("response", (r) => {
  if (r.status() >= 300) console.log(`response ${r.status()}: ${r.url()}`);
});
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(5000);
console.log("data-agent-boot =", await page.evaluate(() => document.documentElement.dataset.agentBoot));
console.log("status text =", await page.locator("#assistant-status").innerText());
await browser.close();
