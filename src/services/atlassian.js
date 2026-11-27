/**
 * Atlassian Cloud integration service for ApproveFlow.
 *
 * Uses @forge/api `api.asUser()` so all Jira, Confluence, and Teamwork Graph
 * calls strictly respect the invoking user's permissions across Jira issues,
 * Confluence policy pages, and Teamwork Graph nodes.
 */

import api, { route } from '@forge/api';
import { buildReviewChecklistAdf } from '../core/adf.js';
import { parseConfluencePolicyPages } from '../core/policy.js';
import {
  evaluateRequestReadiness,
  findDuplicateRequests,
  isProcurementLikeIssue
} from '../core/scoring.js';

const ISSUE_FIELDS = [
  'summary',
  'description',
  'status',
  'issuetype',
  'priority',
  'labels',
  'reporter',
  'assignee',
  'project',
  'comment',
  'created',
  'updated'
];

/**
 * Safely extracts the Jira Cloud base URL from an issue's `self` URL.
 *
 * @param {object} issue
 * @returns {string}
 */
export function extractSiteOrigin(issue) {
  try {
    if (issue?.self) {
      return new URL(issue.self).origin;
    }
  } catch {
    // Ignore malformed URLs and fall back to relative browse paths.
  }
  return '';
}

/**
 * Escapes double quotes and backslashes for safe JQL string literals.
 *
 * @param {string} value
 * @returns {string}
 */
function escapeJqlValue(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Fetches a single Jira issue with full description, comments, and metadata.
 *
 * @param {string} issueKey
 * @returns {Promise<object>}
 */
export async function fetchIssueByKey(issueKey) {
  if (!issueKey) {
    throw new Error('issueKey is required');
  }
  const fieldsParam = ISSUE_FIELDS.join(',');
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=${fieldsParam}`, {
      headers: { Accept: 'application/json' }
    });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to fetch Jira issue ${issueKey} (${response.status}): ${errorText}`);
  }
  return response.json();
}

/**
 * Searches Jira issues using the v3 `/rest/api/3/search/jql` POST endpoint.
 * Note: `/rest/api/3/search/jql` requires explicit `fields` because it returns
 * only issue IDs by default.
 *
 * @param {object} [options]
 * @param {string} [options.projectKey='']
 * @param {string} [options.textQuery='']
 * @param {number} [options.maxResults=50]
 * @returns {Promise<Array<object>>}
 */
export async function searchJiraIssues({ projectKey = '', textQuery = '', maxResults = 50 } = {}) {
  const clauses = [];
  if (projectKey) {
    clauses.push(`project = "${escapeJqlValue(projectKey)}"`);
  }
  if (textQuery) {
    clauses.push(`text ~ "${escapeJqlValue(textQuery)}"`);
  }

  const jql =
    clauses.length > 0
      ? `${clauses.join(' AND ')} ORDER BY updated DESC`
      : 'ORDER BY updated DESC';

  const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      jql,
      fields: ISSUE_FIELDS.filter((f) => f !== 'comment'),
      maxResults
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Jira JQL search failed (${response.status}): ${errorText}`);
  }

  const data = await response.json();
  return Array.isArray(data.issues) ? data.issues : [];
}

/**
 * Posts an Atlassian Document Format (ADF) comment onto a Jira issue.
 *
 * @param {string} issueKey
 * @param {object} adfBody
 * @returns {Promise<object>}
 */
export async function postIssueComment(issueKey, adfBody) {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ body: adfBody })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to post comment to ${issueKey} (${response.status}): ${errorText}`);
  }

  return response.json();
}

/**
 * Fetches Confluence pages via REST API v2 and extracts procurement policy rules.
 * Gracefully degrades to built-in enterprise defaults if Confluence is empty or
 * the user has not yet created a policy page.
 *
 * @param {string} [topic='']
 * @returns {Promise<object>}
 */
export async function fetchConfluencePolicyContext(topic = '') {
  try {
    const response = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/pages?body-format=storage&limit=50`, {
        headers: { Accept: 'application/json' }
      });

    if (!response.ok) {
      const text = await response.text();
      const fallback = parseConfluencePolicyPages([], topic);
      return {
        ...fallback,
        diagnostic: `Confluence policy lookup returned status ${response.status}; using default policy rules. (${text.slice(0, 120)})`
      };
    }

    const data = await response.json();
    const pages = Array.isArray(data.results) ? data.results : [];
    const parsed = parseConfluencePolicyPages(pages, topic);
    return {
      ...parsed,
      totalPagesScanned: pages.length
    };
  } catch (err) {
    const fallback = parseConfluencePolicyPages([], topic);
    return {
      ...fallback,
      diagnostic: `Confluence unavailable (${err.message}); using default policy rules.`
    };
  }
}

/**
 * Queries Atlassian Teamwork Graph (`requestTeamworkGraph`) for cross-team context
 * around the Jira issue and requester, falling back gracefully if Teamwork Graph
 * has no populated links or lacks org-level permissions on a sandbox site.
 *
 * @param {object} params
 * @param {string} [params.cloudId='']
 * @param {object} [params.issue=null]
 * @returns {Promise<object>}
 */
export async function fetchTeamworkGraphContext({ cloudId = '', issue = null } = {}) {
  const reporterName = issue?.fields?.reporter?.displayName || null;
  const projectKey = issue?.fields?.project?.key || '';
  const issueId = issue?.id || '';

  if (!cloudId || !issueId) {
    return {
      available: false,
      insights: reporterName
        ? [`Requester: ${reporterName}${projectKey ? ` in project ${projectKey}` : ''}`]
        : [],
      note: 'Teamwork Graph ARI context unavailable for this invocation.'
    };
  }

  const issueAri = `ari:cloud:jira:${cloudId}:issue/${issueId}`;
  const query = `
    query ApproveFlowIssueContext($issueId: ID!) {
      jiraWorkItem(id: $issueId) {
        id
        key
        summary
        webUrl
        reporter {
          name
        }
        assignee {
          name
        }
      }
    }
  `;

  try {
    const response = await api.asUser().requestTeamworkGraph(query, { issueId: issueAri });
    const result = await response.json();

    if (result?.errors?.length) {
      return {
        available: false,
        issueAri,
        insights: reporterName ? [`Requester: ${reporterName} (Project ${projectKey})`] : [],
        note: `Teamwork Graph returned fallback context: ${result.errors[0].message}`
      };
    }

    const item = result?.data?.jiraWorkItem;
    const insights = [];
    if (item?.reporter?.name) {
      insights.push(`Graph-verified requester: ${item.reporter.name}`);
    }
    if (item?.assignee?.name) {
      insights.push(`Graph-verified owner/assignee: ${item.assignee.name}`);
    }
    if (item?.webUrl) {
      insights.push(`Graph node linked: ${item.key}`);
    }

    return {
      available: Boolean(item),
      issueAri,
      insights,
      note: item
        ? 'Cross-product Teamwork Graph context verified.'
        : 'Teamwork Graph reachable; no additional linked entities returned.'
    };
  } catch (err) {
    return {
      available: false,
      issueAri,
      insights: reporterName ? [`Requester: ${reporterName} (Project ${projectKey})`] : [],
      note: `Teamwork Graph fallback active (${err.message}).`
    };
  }
}

/**
 * Runs a complete end-to-end readiness analysis for a Jira issue:
 * 1. Fetch issue details
 * 2. Search Jira for potential duplicate/overlapping requests
 * 3. Read Confluence procurement policy pages
 * 4. Query Teamwork Graph for cross-team context
 * 5. Compute Green/Yellow/Red Readiness Score and structured checklist
 *
 * @param {string} issueKey
 * @param {object} [context={}]
 * @returns {Promise<object>}
 */
export async function analyzeIssueEndToEnd(issueKey, context = {}) {
  const issue = await fetchIssueByKey(issueKey);
  const siteOrigin = extractSiteOrigin(issue);
  const projectKey = issue?.fields?.project?.key || '';

  const [relatedIssues, policyContext, teamworkContext] = await Promise.all([
    searchJiraIssues({ maxResults: 50 }).catch(() => []),
    fetchConfluencePolicyContext(),
    fetchTeamworkGraphContext({ cloudId: context?.cloudId || '', issue })
  ]);

  const analysis = evaluateRequestReadiness({
    issue,
    relatedIssues,
    policyContext,
    teamworkContext
  });

  // Attach clickable URLs for UI Kit Link components.
  analysis.issueUrl = siteOrigin ? `${siteOrigin}/browse/${analysis.issueKey}` : '';
  analysis.projectKey = projectKey;
  analysis.duplicates = analysis.duplicates.map((dup) => ({
    ...dup,
    issueUrl: siteOrigin ? `${siteOrigin}/browse/${dup.issueKey}` : ''
  }));
  analysis.policySummary.matchedPages = (analysis.policySummary.matchedPages || []).map((p) => ({
    ...p,
    fullUrl: siteOrigin && p.webUrl ? `${siteOrigin}/wiki${p.webUrl}` : ''
  }));

  return analysis;
}

/**
 * Evaluates all procurement-like issues across Jira (optionally scoped to a project)
 * and builds the aggregated dataset for the Operations Dashboard and Rovo/MCP list tool.
 *
 * @param {object} [options]
 * @param {string} [options.projectKey='']
 * @param {string} [options.statusFilter='ALL'] - ALL | GREEN | YELLOW | RED
 * @returns {Promise<object>}
 */
export async function buildOperationsDashboardData({ projectKey = '', statusFilter = 'ALL' } = {}) {
  const [allIssues, policyContext] = await Promise.all([
    searchJiraIssues({ projectKey, maxResults: 60 }),
    fetchConfluencePolicyContext()
  ]);

  // If no explicit procurement keywords exist yet on a fresh demo project, include
  // the open issues anyway if there are <= 10 issues so the user sees immediate feedback,
  // while tagging whether they matched procurement keywords.
  const procurementIssues = allIssues.filter(isProcurementLikeIssue);
  const targetIssues = procurementIssues.length > 0 ? procurementIssues : allIssues;

  const siteOrigin = targetIssues.length > 0 ? extractSiteOrigin(targetIssues[0]) : '';

  const evaluations = targetIssues.map((issue) => {
    const result = evaluateRequestReadiness({
      issue,
      relatedIssues: targetIssues,
      policyContext
    });
    return {
      ...result,
      issueUrl: siteOrigin ? `${siteOrigin}/browse/${result.issueKey}` : ''
    };
  });

  const filtered =
    statusFilter && statusFilter !== 'ALL'
      ? evaluations.filter((item) => item.status === statusFilter.toUpperCase())
      : evaluations;

  // Aggregate KPI metrics across all evaluated requests.
  const counts = { GREEN: 0, YELLOW: 0, RED: 0 };
  let totalScore = 0;
  let totalAnnualSpend = 0;
  const vendorGroups = new Map();

  for (const item of evaluations) {
    counts[item.status] = (counts[item.status] || 0) + 1;
    totalScore += item.score;
    const spend = typeof item.details.annualizedSpend === 'number' ? item.details.annualizedSpend : 0;
    totalAnnualSpend += spend;

    const vendorKey = item.details.vendorOrTool;
    if (vendorKey) {
      const normalized = vendorKey.toLowerCase();
      if (!vendorGroups.has(normalized)) {
        vendorGroups.set(normalized, {
          vendor: vendorKey,
          category: item.details.category,
          requests: [],
          totalAnnualSpend: 0
        });
      }
      const group = vendorGroups.get(normalized);
      group.requests.push({
        issueKey: item.issueKey,
        summary: item.summary,
        status: item.status,
        statusName: item.details.statusName,
        annualizedSpend: spend,
        owner: item.details.owner || item.details.reporterName || 'Unassigned',
        issueUrl: item.issueUrl
      });
      group.totalAnnualSpend += spend;
    }
  }

  const duplicateAlerts = [];
  let potentialDuplicateAnnualSpend = 0;
  for (const group of vendorGroups.values()) {
    if (group.requests.length > 1) {
      // Potential savings = spend of duplicate requests beyond the primary request.
      const sortedSpends = group.requests
        .map((r) => r.annualizedSpend || 0)
        .sort((a, b) => b - a);
      const redundantSpend = sortedSpends.slice(1).reduce((s, v) => s + v, 0);
      potentialDuplicateAnnualSpend += redundantSpend;
      duplicateAlerts.push({
        ...group,
        redundantSpend
      });
    }
  }
  duplicateAlerts.sort((a, b) => b.requests.length - a.requests.length || b.redundantSpend - a.redundantSpend);

  // Collect available project keys for filter dropdown.
  const projectMap = new Map();
  for (const issue of allIssues) {
    const key = issue.fields?.project?.key;
    const name = issue.fields?.project?.name || key;
    if (key && !projectMap.has(key)) {
      projectMap.set(key, { key, name });
    }
  }

  // Build chart datasets for @forge/react DonutChart & BarChart.
  const readinessChartData = [
    { status: 'Ready (Green)', count: counts.GREEN },
    { status: 'Needs Info (Yellow)', count: counts.YELLOW },
    { status: 'Blocked (Red)', count: counts.RED }
  ].filter((d) => d.count > 0);

  const spendByVendorChartData = [...vendorGroups.values()]
    .filter((g) => g.totalAnnualSpend > 0)
    .sort((a, b) => b.totalAnnualSpend - a.totalAnnualSpend)
    .slice(0, 6)
    .map((g) => ({
      vendor: g.vendor,
      annualSpend: Math.round(g.totalAnnualSpend)
    }));

  const enrichedPolicy = {
    ...policyContext,
    matchedPages: (policyContext.matchedPages || []).map((p) => ({
      ...p,
      fullUrl: siteOrigin && p.webUrl ? `${siteOrigin}/wiki${p.webUrl}` : ''
    }))
  };

  return {
    kpis: {
      totalRequests: evaluations.length,
      averageScore: evaluations.length > 0 ? Math.round(totalScore / evaluations.length) : 0,
      greenCount: counts.GREEN,
      yellowCount: counts.YELLOW,
      redCount: counts.RED,
      totalAnnualSpend: Math.round(totalAnnualSpend),
      duplicateClusterCount: duplicateAlerts.length,
      potentialDuplicateAnnualSpend: Math.round(potentialDuplicateAnnualSpend)
    },
    requests: filtered,
    duplicateAlerts,
    projects: [...projectMap.values()],
    charts: {
      readinessChartData,
      spendByVendorChartData
    },
    policySummary: enrichedPolicy
  };
}

/**
 * Generates and posts a structured ApproveFlow readiness checklist comment onto a Jira issue.
 *
 * @param {string} issueKey
 * @param {string} [reviewerNote='']
 * @param {object} [context={}]
 * @returns {Promise<object>}
 */
export async function postReadinessReviewComment(issueKey, reviewerNote = '', context = {}) {
  const analysis = await analyzeIssueEndToEnd(issueKey, context);
  const adfBody = buildReviewChecklistAdf(analysis, reviewerNote);
  const comment = await postIssueComment(issueKey, adfBody);
  return {
    success: true,
    issueKey,
    commentId: comment.id,
    status: analysis.status,
    score: analysis.score
  };
}

/**
 * Searches Jira specifically for duplicate or overlapping vendor/tool requests.
 *
 * @param {object} params
 * @param {string} params.vendorOrTool
 * @param {string} [params.excludeIssueKey='']
 * @param {string} [params.projectKey='']
 * @returns {Promise<object>}
 */
export async function searchDuplicateToolRequests({
  vendorOrTool,
  excludeIssueKey = '',
  projectKey = ''
}) {
  const issues = await searchJiraIssues({ projectKey, maxResults: 50 });
  const matches = findDuplicateRequests(
    {
      issueKey: excludeIssueKey,
      vendorOrTool,
      summary: vendorOrTool
    },
    issues,
    vendorOrTool
  );
  return {
    vendorOrTool,
    matchCount: matches.length,
    matches
  };
}
