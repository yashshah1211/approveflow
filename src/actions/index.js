/**
 * Backend Forge handlers for Rovo Agent (`rovo:agent`) and Atlassian MCP (`rovo:mcp`) actions.
 *
 * Note: Forge action invocations may supply manifest-declared inputs directly on
 * `payload` or nested under `payload.payload` depending on the invocation surface
 * (Rovo Chat, Rovo Studio, or external MCP client). `extractInputs()` normalizes both.
 */

import {
  analyzeIssueEndToEnd,
  buildOperationsDashboardData,
  fetchConfluencePolicyContext,
  postReadinessReviewComment,
  searchDuplicateToolRequests
} from '../services/atlassian.js';

/**
 * Normalizes input parameters from Forge action invocation payloads.
 *
 * @param {object} rawPayload
 * @returns {object}
 */
function extractInputs(rawPayload) {
  if (!rawPayload || typeof rawPayload !== 'object') {
    return {};
  }
  if (rawPayload.payload && typeof rawPayload.payload === 'object') {
    return { ...rawPayload, ...rawPayload.payload };
  }
  return rawPayload;
}

/**
 * Resolves an issue key either from explicit action input or the active Rovo Jira context.
 *
 * @param {object} inputs
 * @param {object} context
 * @returns {string}
 */
function resolveIssueKey(inputs, context) {
  return (
    inputs.issueKey ||
    context?.extension?.issue?.key ||
    context?.jira?.issueKey ||
    ''
  ).trim();
}

/**
 * Action: `check-request-readiness`
 * Evaluates a Jira software/vendor/budget request ticket for completeness,
 * duplicate tools, Confluence policy compliance, and Green/Yellow/Red readiness score.
 */
export async function checkRequestReadinessAction(payload, context) {
  const inputs = extractInputs(payload);
  const issueKey = resolveIssueKey(inputs, context);

  if (!issueKey) {
    return {
      error: 'Please provide a Jira issueKey (for example, PROC-12) so ApproveFlow can evaluate readiness.'
    };
  }

  const analysis = await analyzeIssueEndToEnd(issueKey, context);
  return {
    issueKey: analysis.issueKey,
    summary: analysis.summary,
    status: analysis.status,
    score: analysis.score,
    approvalTier: analysis.tier,
    extractedDetails: analysis.details,
    missingItems: analysis.missingItems,
    duplicates: analysis.duplicates,
    policyRules: analysis.policySummary.rulesSummary,
    teamworkContext: analysis.teamworkContext,
    recommendedNextStep: analysis.recommendedNextStep
  };
}

/**
 * Action: `find-duplicate-requests`
 * Searches Jira for duplicate or overlapping vendor/tool requests.
 */
export async function findDuplicateRequestsAction(payload) {
  const inputs = extractInputs(payload);
  const vendorOrTool = (inputs.vendorOrTool || '').trim();

  if (!vendorOrTool) {
    return {
      error: 'Please specify a vendorOrTool name (for example, "Figma" or "Cursor") to search for duplicates.'
    };
  }

  return searchDuplicateToolRequests({
    vendorOrTool,
    excludeIssueKey: (inputs.excludeIssueKey || '').trim(),
    projectKey: (inputs.projectKey || '').trim()
  });
}

/**
 * Action: `lookup-procurement-policy`
 * Reads Confluence pages for software, vendor, security, and budget approval policies.
 */
export async function lookupProcurementPolicyAction(payload) {
  const inputs = extractInputs(payload);
  const topic = (inputs.topic || '').trim();
  const policy = await fetchConfluencePolicyContext(topic);

  return {
    source: policy.source,
    autoApproveMaxAnnual: policy.autoApproveMaxAnnual,
    securityReviewThresholdAnnual: policy.securityReviewThresholdAnnual,
    executiveApprovalThresholdAnnual: policy.executiveApprovalThresholdAnnual,
    tiers: policy.tiers,
    matchedPages: policy.matchedPages,
    rulesSummary: policy.rulesSummary,
    diagnostic: policy.diagnostic || null
  };
}

/**
 * Action: `post-readiness-comment`
 * Posts a structured ApproveFlow readiness review checklist comment onto a Jira issue.
 */
export async function postReadinessCommentAction(payload, context) {
  const inputs = extractInputs(payload);
  const issueKey = resolveIssueKey(inputs, context);

  if (!issueKey) {
    return {
      error: 'Please provide a Jira issueKey before posting a readiness review comment.'
    };
  }

  return postReadinessReviewComment(issueKey, inputs.reviewerNote || '', context);
}

/**
 * Action: `list-blocked-approvals`
 * Lists open software/vendor/budget requests across Jira filtered by readiness status.
 */
export async function listBlockedApprovalsAction(payload) {
  const inputs = extractInputs(payload);
  const projectKey = (inputs.projectKey || '').trim();
  const statusFilter = (inputs.statusFilter || 'ALL').trim().toUpperCase();

  const dashboard = await buildOperationsDashboardData({
    projectKey,
    statusFilter
  });

  return {
    kpis: dashboard.kpis,
    requests: dashboard.requests.slice(0, 20).map((r) => ({
      issueKey: r.issueKey,
      summary: r.summary,
      status: r.status,
      score: r.score,
      vendorOrTool: r.details.vendorOrTool,
      annualizedSpend: r.details.annualizedSpend,
      missingItems: r.missingItems,
      duplicateCount: r.duplicates.length
    })),
    duplicateAlerts: dashboard.duplicateAlerts
  };
}
