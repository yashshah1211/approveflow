---
name: approveflow-review
description: Evaluate Jira software, vendor, contractor, and budget requests for procurement readiness, duplicate SaaS spend, and Confluence policy compliance.
allowed-tools: check-request-readiness find-duplicate-requests lookup-procurement-policy post-readiness-comment list-blocked-approvals
---

# ApproveFlow Procurement & Request Readiness Skill

Use this skill whenever a user in Finance, Legal, Operations, Procurement, or Engineering asks to review, triage, audit, or unblock a software, SaaS tool, vendor, contractor, or budget request in Jira and Confluence.

## Standard Review Workflow

1. **Evaluate Request Readiness (`check-request-readiness`)**
   - Call `check-request-readiness` with the Jira `issueKey` (or infer from the active Jira issue context).
   - Inspect the returned Green / Yellow / Red status, 0–100 score, approval tier, missing details (vendor, cost/cadence, business justification, owner, security/legal review), duplicate alerts, and Teamwork Graph context.

2. **Cross-Check Duplicate Tools & Spend (`find-duplicate-requests`)**
   - When the user asks whether another team already requested or uses the same vendor/tool (e.g., Figma, Cursor, Slack), call `find-duplicate-requests` with `vendorOrTool` and `excludeIssueKey` to surface overlapping Jira tickets and consolidation opportunities.

3. **Verify Company Policy Thresholds (`lookup-procurement-policy`)**
   - Call `lookup-procurement-policy` with an optional `topic` (such as `security`, `software`, or `budget`) to retrieve live Confluence policy pages, spend thresholds, and required approvers.

4. **Triage Queue Across Jira (`list-blocked-approvals`)**
   - When asked for an operations summary, blocked approvals, or duplicate spend alerts across a project, call `list-blocked-approvals` (optionally filtered by `projectKey` and `statusFilter`).

5. **Post Structured Feedback (`post-readiness-comment`)**
   - Only when the user asks to post feedback or notify the requester on a ticket, call `post-readiness-comment` with `issueKey` and an optional `reviewerNote` to add a structured checklist comment on the Jira issue.

## Response Style
- Lead with the **Readiness Status** (`GREEN`, `YELLOW`, or `RED`), numeric score (`X/100`), estimated annualized spend, and required approval tier.
- Bullet any missing items or duplicate tool alerts concisely, and recommend one clear next action.
