\# AI Exploratory Testing Agent



An open-source agent that explores web applications on its own, finds

potential defects, verifies them by replay, and writes structured bug

reports. It runs entirely on open-source tools and a \*\*local LLM\*\*, so

there are no API costs and your data stays on your machine.



> \*\*Status: early prototype.\*\* It works on simple apps and detects

> technical failures only. See (#limitations).



\## What it does



\- \*\*Explores\*\* an app by itself: observes the page, asks a local LLM for

&#x20; the next action, and acts with Playwright

\- \*\*Detects\*\* console errors, JavaScript exceptions, failed requests and

&#x20; HTTP 4xx/5xx responses

\- \*\*Verifies\*\* each suspected defect by replaying the run in a fresh

&#x20; browser (confirmed / flaky / unverified)

\- \*\*Reports\*\* with screenshots, numbered reproduction steps, Markdown bug

&#x20; reports and an Excel summary

\- \*\*Respects guardrails\*\*: allowed domain, forbidden words, step and time

&#x20; limits, all enforced in code (not by the LLM)

\- \*\*Follows priorities and charters\*\*: business-priority keywords and

&#x20; reusable exploration instructions



\## Requirements



\- Node.js 20 or newer

\- (https://ollama.com) with a local model, for example

&#x20; `ollama pull qwen2.5:7b` (about 8 GB RAM; use `qwen2.5:3b` on less)



\## Quick start



```

git clone https://github.com/shinojav/ai-exploratory-testing-agent.git

cd ai-exploratory-testing-agent

npm install

npx playwright install chromium

copy config.example.json config.json

```



macOS/Linux: use `cp` instead of `copy`.



Run it against the included demo app, which has 5 planted bugs:



```

npm run demo-app                                   (terminal 1)

npm run eval -- first-run navigation-sweep         (terminal 2)

```



Run it on your own app (\*\*only apps you own or have written permission

to test\*\*):



```

npm run agent -- config.json checkout-flow

npm run verify

npm run report

```



Results appear in `output/`: screenshots, `run-log.json`,

`verified-findings.json`, `reports/\*.md` and `bug-report.xlsx`.



\## Configuration



Copy `config.example.json` to `config.json` and edit:



| Setting | Purpose |

|---|---|

| `startUrl` | Where exploring begins |

| `allowedDomain` | The agent cannot leave this domain |

| `mission` | What to explore, in plain language |

| `forbiddenWords` | Elements whose label contains these are never touched |

| `priorities` | Keywords marking high/medium business areas |

| `charters` | Reusable exploration instructions |

| `maxSteps`, `maxMinutes` | Hard limits per run |

| `storageState` | Optional saved login session |



\## Safety



\- Use a \*\*test or staging\*\* environment with \*\*test accounts and fake

&#x20; data\*\*, never production.

\- Add every irreversible action (delete, pay, send, cancel) to

&#x20; `forbiddenWords`.

\- Never commit `auth\*.json` or private configs. The `.gitignore` already

&#x20; excludes them.



\## Limitations



\- Detects technical failures only; it does not know business rules, so it

&#x20; cannot find wrong prices, wrong calculations or confusing wording

\- Small local models are inconsistent; results vary between runs

\- No support yet for CAPTCHAs, two-factor login, pop-up windows or file

&#x20; uploads

\- Severity rating is rule-based and basic



\## Roadmap



\- \[ ] Vision-model checks for visual defects

\- \[ ] More actions (back, refresh, scroll, select)

\- \[ ] Scripted login step

\- \[ ] Better severity and deduplication

\- \[ ] Jira / GitHub Issues export



\## Contributing



Issues and pull requests are welcome. Please run

`npm run eval -- my-change navigation-sweep` before and after a change

and include the results in your pull request.



\## License



Apache License 2.0. See (LICENSE).

