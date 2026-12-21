# LokerDollar Agents

An open agentic website: an agent network that runs in your browser and answers
questions about remote jobs that people in Indonesia can really take.

- Live site: https://lokerdollar.com/agents/
- Built for the Cognizant Open Agentic Web Challenge, following the Worldwide
  Agentic Web MVP specification
  (https://github.com/cognizant-ai-labs/agentic-web).

## What it does

Most remote job ads never say whether someone living in Indonesia can be hired.
The agent network searches the active remote jobs that LokerDollar indexes, tells
you what each ad says about who can apply, and reads pay and skill data. A job
whose ad says nothing about Indonesia is shown as "unknown", never as open.

The network has four agents:

| Agent | Job |
| --- | --- |
| Front agent (`lokerdollar_assistant`) | Talks to the visitor and hands the request to a specialist |
| Job Scout | Searches active remote jobs and checks one job, with its eligibility label |
| Market Analyst | Monthly salary benchmarks in rupiah (with sample sizes), skill demand, hiring trends |
| Employer Desk | Points employers to a free hiring brief and files bulk-data requests that a person answers |

The front agent can also ask one partner site, Bounty Desk
(https://jdz-green.github.io/bounty-desk/bounty_desk), about paid bounties for
agents. The visitor agrees on a card first, and their model key is never sent to
the partner.

The network cannot apply to jobs or take payments, and it says so.

## Where the data comes from

All facts come from a public, anonymous MCP server over LokerDollar's job index:
`https://mcp.lokerdollar.com/mcp`. It sends CORS headers, so any agent website
can use it. The site asks the visitor before it contacts that server for the first
time.

## Model setup (bring your own key)

The site pays for no model calls. Open "AI model settings" on the page, pick a
provider (Mozilla Otari by default, or OpenRouter or another OpenAI-compatible
router) and paste your key. The key stays in your browser and is sent only to the
provider you picked. Nothing in this repository contains a key.

## Layout

```
public/agents/
  index.html, site.js, *.css        the page and its mount code
  agent-manifest.json               networks, front agent, default router, peer policy
  lokerdollar_jobs.hocon            the network source (Neuro SAN HOCON)
  lokerdollar_jobs.network.json     the resolved network the runtime loads
  links.json, agent-mcp.json        link map and agent-MCP descriptor
  .well-known/nsdeploy*.json        discovery files
  runtime/                          browser runtime (Apache-2.0, modified copy, see below)
tests/
  agentic-web-agents.spec.ts        end-to-end test (runs against the main app, see below)
.github/workflows/conformance.yml   runs the sponsor's conformance check
```

To serve it, publish the contents of `public/agents/` at `/agents/` on any static
host (the files must be sent with `access-control-allow-origin: *` so other agent
sites can fetch the manifest and network).

## Conformance check

The challenge publishes a script that checks a site against the Stage 1 criteria.
The workflow in `.github/workflows/conformance.yml` clones the sponsor's repository
and runs

```
node conformance/check_site.mjs https://lokerdollar.com/agents/
```

on GitHub Actions (Node 22, no model key, so the one optional real-model request is
skipped). Run it from the Actions tab with "Run workflow", or on every push. The
full output is in each run's job summary.

## Tests

`tests/agentic-web-agents.spec.ts` is a Playwright test of the page: it publishes
the manifest, boots the runtime, shows the consent card for the MCP server, and
checks that job rows from a tool result reach the model and a job link appears in
the reply. It stubs the model. It runs inside the main LokerDollar web app's test
setup and is included here as a reference.

## License

Our own files are MIT licensed (see `LICENSE`). `public/agents/runtime/` is an
unchanged copy of the challenge's browser runtime
(https://github.com/cognizant-ai-labs/agentic-web, `skills/agentify-website/runtime`,
commit 59efd72, 2026-12-20), itself an edited copy of the Apache-2.0 nsdeploy runtime.
It keeps its Apache-2.0 license (`public/agents/runtime/LICENSE.txt`), and its
`README.md` lists the edits made to nsdeploy.
