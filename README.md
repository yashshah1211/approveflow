# ApproveFlow — Smart Software, Vendor & Budget Request Reviewer

Built for **Codegeist 2026** (Main Category: **Apps for Business Teams**, plus **Best App with Atlassian MCP**, **Best Agents**, and **Teamwork Graph**).

ApproveFlow turns Jira and Confluence into an intelligent procurement, software, vendor, and budget readiness gatekeeper before requests hit Finance, Legal, or InfoSec queues.

---

## Features

1. **Ticket Readiness Panel (`jira:issuePanel`, UI Kit `render: native`)**
   - Reads the active Jira issue (ADF description, comments, assignee, reporter, labels).
   - Extracts vendor/tool name, seat count, cost & billing cadence, annualized spend, business justification, owner, and security/legal signals.
   - Searches Jira (`/rest/api/3/search/jql`) for duplicate or overlapping tool requests.
   - Reads Confluence procurement policy pages (`/wiki/api/v2/pages`) and extracts spend tiers & security thresholds (falling back cleanly to built-in enterprise defaults if no policy page exists yet).
   - Queries **Teamwork Graph** (`requestTeamworkGraph`) for cross-product issue & requester context.
   - Renders a **Green / Yellow / Red Readiness Score (0–100)** with one-click **Post Review Comment** (structured ADF checklist) and **Re-analyze**.

2. **Operations Dashboard (`jira:globalPage`, UI Kit `render: native`)**
   - Cross-project command center showing all open software, vendor, and budget requests.
   - Executive KPI cards (Total Evaluated, Blocked/Needs Info, Total Requested Annual Spend, Potential Duplicate Savings).
   - Interactive UI Kit `DonutChart` (Readiness Breakdown) and `BarChart` (Top Tools by Annual Spend).
   - Dedicated tabs for **All Requests**, **Duplicate Tool Alerts**, **Blocked & Needs Info**, and **Active Policy Rules**, plus an **Inspect** modal and quick **Post Checklist** action.

3. **Built-in Rovo AI Agent (`rovo:agent` + `rovo:skill` + `action`)**
   - **ApproveFlow Reviewer** agent with `SKILL.md` (`src/skills/approveflow-review/SKILL.md`) and 5 real Forge actions:
     - `check-request-readiness`
     - `find-duplicate-requests`
     - `lookup-procurement-policy`
     - `post-readiness-comment`
     - `list-blocked-approvals`

4. **Atlassian MCP Server (`rovo:mcp`)**
   - Exposes ApproveFlow's 5 readiness, duplicate-search, Confluence policy, queue-triage, and comment actions via `approveflow-mcp` for Rovo Studio and external MCP clients (such as Cursor or Claude).
   - *Note on `app.rovo`:* `@forge/cli@16.0.0` (`@forge/manifest@13.9.1`) validates `AppSchema` with `additionalProperties: false` before `app.rovo` was added to the local schema. When upgrading `@forge/cli` ahead of the January 5, 2027 enforcement date, uncomment the `app.rovo` block in `manifest.yml`.

---

## Project Structure

```text
approveflow/
├── assets/approveflow-icon.svg
├── manifest.yml
├── package.json
├── src/
│   ├── index.js                         # Exports resolver handler & Rovo/MCP action handlers
│   ├── core/
│   │   ├── adf.js                       # ADF text extraction & structured review comment builder
│   │   ├── policy.js                    # Confluence storage parser & approval tier defaults
│   │   └── scoring.js                   # Cost/vendor extraction, duplicate detection & 0-100 scoring
│   ├── services/
│   │   └── atlassian.js                 # Jira REST v3, Confluence REST v2 & Teamwork Graph service
│   ├── resolvers/index.js               # UI Kit backend resolvers
│   ├── actions/index.js                 # Rovo Agent & MCP action handlers
│   ├── frontend/
│   │   ├── index.jsx                    # jira:issuePanel (Ticket Readiness Panel)
│   │   ├── dashboard.jsx                # jira:globalPage (Operations Dashboard)
│   │   └── utils.js                     # Shared UI Kit theme/currency helpers
│   └── skills/approveflow-review/
│       └── SKILL.md                     # Rovo Agent Skill instructions
└── test/
    └── approveflow.test.js              # Automated Node unit tests
```

---

## Local Verification & Deployment Checklist

Run these commands from `c:\Users\yashs\.gemini\antigravity\scratch\approveflow\approveflow` in PowerShell:

```powershell
# 1. Run unit tests & ESLint
npm test
npm run lint

# 2. Validate Forge manifest & code
forge lint

# 3. Deploy to development environment
forge deploy --non-interactive -e development

# 4. Install onto your Atlassian Cloud demo site (Jira + Confluence)
forge install --non-interactive --site <your-site>.atlassian.net --product jira --environment development
forge install --non-interactive --site <your-site>.atlassian.net --product confluence --environment development
```
