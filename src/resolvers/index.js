/**
 * UI Kit backend resolvers for ApproveFlow's Jira Issue Panel and Global Operations Dashboard.
 */

import Resolver from '@forge/resolver';
import {
  analyzeIssueEndToEnd,
  buildOperationsDashboardData,
  fetchConfluencePolicyContext,
  postReadinessReviewComment
} from '../services/atlassian.js';

const resolver = new Resolver();

/**
 * Analyzes the currently viewed Jira issue (or an explicit issueKey).
 */
resolver.define('analyzeCurrentIssue', async (req) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  if (!issueKey) {
    throw new Error('Could not determine Jira issue key from extension context.');
  }
  return analyzeIssueEndToEnd(issueKey, req.context);
});

/**
 * Posts ApproveFlow's structured readiness checklist comment to the Jira issue.
 */
resolver.define('postChecklistComment', async (req) => {
  const issueKey = req.payload?.issueKey || req.context?.extension?.issue?.key;
  if (!issueKey) {
    throw new Error('Could not determine Jira issue key to post comment.');
  }
  const reviewerNote = req.payload?.reviewerNote || '';
  return postReadinessReviewComment(issueKey, reviewerNote, req.context);
});

/**
 * Aggregates all open procurement/software/vendor requests across Jira for the
 * Operations Dashboard global page.
 */
resolver.define('getDashboardData', async (req) => {
  const projectKey = req.payload?.projectKey || '';
  const statusFilter = req.payload?.statusFilter || 'ALL';
  return buildOperationsDashboardData({ projectKey, statusFilter });
});

/**
 * Fetches live Confluence procurement policy pages and parsed thresholds.
 */
resolver.define('getPolicyDetails', async (req) => {
  const topic = req.payload?.topic || '';
  return fetchConfluencePolicyContext(topic);
});

export const handler = resolver.getDefinitions();
