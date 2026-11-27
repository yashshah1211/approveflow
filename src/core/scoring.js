/**
 * Core ApproveFlow request extraction, duplicate detection, and readiness scoring engine.
 *
 * Pure deterministic JavaScript so the same logic powers:
 *  - Jira Issue Panel (real-time readiness score)
 *  - Operations Global Page Dashboard (cross-project queue & spend analytics)
 *  - Rovo Agent & Atlassian MCP Server tools
 *  - Automated Node test suite
 */

import { extractTextFromAdf } from './adf.js';
import { DEFAULT_PROCUREMENT_POLICY } from './policy.js';

/**
 * Known software & SaaS vendor catalog for accurate recognition and category overlap detection.
 */
export const VENDOR_CATALOG = [
  { name: 'Figma', category: 'Design', aliases: ['figma', 'figjam'] },
  { name: 'Slack', category: 'Messaging', aliases: ['slack'] },
  { name: 'Notion', category: 'Docs & Wiki', aliases: ['notion'] },
  { name: 'Linear', category: 'Project Tracking', aliases: ['linear'] },
  { name: 'GitHub', category: 'Developer Tools', aliases: ['github', 'github copilot', 'copilot'] },
  { name: 'Cursor', category: 'AI Coding', aliases: ['cursor', 'cursor pro'] },
  { name: 'Claude', category: 'AI Assistant', aliases: ['claude', 'anthropic'] },
  { name: 'ChatGPT', category: 'AI Assistant', aliases: ['chatgpt', 'openai'] },
  { name: 'Datadog', category: 'Observability', aliases: ['datadog'] },
  { name: 'Sentry', category: 'Observability', aliases: ['sentry'] },
  { name: 'Zoom', category: 'Video Conferencing', aliases: ['zoom'] },
  { name: 'Miro', category: 'Whiteboarding', aliases: ['miro'] },
  { name: 'Loom', category: 'Video Messaging', aliases: ['loom'] },
  { name: 'HubSpot', category: 'CRM', aliases: ['hubspot'] },
  { name: 'Salesforce', category: 'CRM', aliases: ['salesforce'] },
  { name: 'Snowflake', category: 'Data Warehouse', aliases: ['snowflake'] },
  { name: 'AWS', category: 'Cloud Infrastructure', aliases: ['aws', 'amazon web services'] },
  { name: 'Vercel', category: 'Hosting', aliases: ['vercel'] },
  { name: 'Postman', category: 'API Tools', aliases: ['postman'] },
  { name: '1Password', category: 'Security', aliases: ['1password'] },
  { name: 'Okta', category: 'Identity', aliases: ['okta'] },
  { name: 'DocuSign', category: 'Legal / eSign', aliases: ['docusign'] },
  { name: 'Canva', category: 'Design', aliases: ['canva'] },
  { name: 'Adobe', category: 'Design', aliases: ['adobe', 'creative cloud', 'acrobat'] },
  { name: 'Gong', category: 'Sales Intelligence', aliases: ['gong'] },
  { name: 'Zendesk', category: 'Support', aliases: ['zendesk'] }
];

const STOP_WORDS = new Set([
  'buy', 'purchase', 'procure', 'request', 'software', 'tool', 'license', 'licenses',
  'seats', 'seat', 'subscription', 'renewal', 'contractor', 'budget', 'approval',
  'for', 'team', 'new', 'need', 'please', 'add', 'upgrade', 'plan', 'monthly',
  'annual', 'yearly', 'vendor', 'account', 'access', 'the', 'and', 'with', 'from'
]);

/**
 * Checks if a Jira issue appears to be a software, vendor, contractor, or budget request.
 *
 * @param {object} issue - Jira issue object.
 * @returns {boolean}
 */
export function isProcurementLikeIssue(issue) {
  const fields = issue?.fields || {};
  const summary = (fields.summary || '').toLowerCase();
  const description = extractTextFromAdf(fields.description).toLowerCase();
  const labels = (fields.labels || []).map((l) => String(l).toLowerCase());
  const issueType = (fields.issuetype?.name || '').toLowerCase();
  const combined = `${summary} ${description} ${labels.join(' ')} ${issueType}`;

  const procurementSignals = [
    'buy', 'purchase', 'procure', 'procurement', 'software', 'saas', 'vendor',
    'contractor', 'budget', 'license', 'seat', 'subscription', 'renewal',
    '/mo', '/yr', 'per month', 'per year', 'annual', 'cost', 'quote', 'invoice', '$'
  ];

  if (procurementSignals.some((signal) => combined.includes(signal))) {
    return true;
  }

  return VENDOR_CATALOG.some((vendor) =>
    vendor.aliases.some((alias) => new RegExp(`\\b${escapeRegex(alias)}\\b`, 'i').test(combined))
  );
}

/**
 * Escapes special RegExp characters in a literal string.
 *
 * @param {string} value
 * @returns {string}
 */
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Identifies the vendor/tool name and category from issue text.
 *
 * @param {string} summary
 * @param {string} descriptionText
 * @returns {{ vendorOrTool: string|null, category: string }}
 */
export function detectVendorAndCategory(summary, descriptionText) {
  const combined = `${summary}\n${descriptionText}`;

  // 1. Check explicit structured field like "Vendor: Acme Corp" or "Tool: Figma"
  const explicitMatch = combined.match(
    /(?:vendor|tool|software|contractor|supplier|product)\s*[:\-]\s*([A-Za-z0-9][A-Za-z0-9 .&_-]{1,45})/i
  );
  if (explicitMatch) {
    const candidate = explicitMatch[1].split(/[\n,;()]/)[0].trim();
    const catalogHit = matchVendorCatalog(candidate);
    if (catalogHit) {
      return { vendorOrTool: catalogHit.name, category: catalogHit.category };
    }
    if (candidate && !STOP_WORDS.has(candidate.toLowerCase())) {
      return { vendorOrTool: candidate, category: 'Vendor / Service' };
    }
  }

  // 2. Match against known SaaS catalog
  const catalogMatch = matchVendorCatalog(combined);
  if (catalogMatch) {
    return { vendorOrTool: catalogMatch.name, category: catalogMatch.category };
  }

  // 3. Infer from "Buy 10 seats of <Name>" or "Purchase <Name> for ..."
  const phraseMatch = summary.match(
    /(?:of|for|purchase|buy|renew|procure|onboard)\s+([A-Z][A-Za-z0-9.&-]{2,30}(?:\s+[A-Z][A-Za-z0-9.&-]{2,20})?)/
  );
  if (phraseMatch) {
    const inferred = phraseMatch[1].trim();
    if (!STOP_WORDS.has(inferred.toLowerCase())) {
      return { vendorOrTool: inferred, category: 'Software / Vendor' };
    }
  }

  return { vendorOrTool: null, category: 'Unspecified' };
}

/**
 * Matches text against the known vendor catalog.
 *
 * @param {string} text
 * @returns {{ name: string, category: string, aliases: string[] }|null}
 */
function matchVendorCatalog(text) {
  const lower = (text || '').toLowerCase();
  for (const entry of VENDOR_CATALOG) {
    for (const alias of entry.aliases) {
      const pattern = new RegExp(`\\b${escapeRegex(alias)}\\b`, 'i');
      if (pattern.test(lower)) {
        return entry;
      }
    }
  }
  return null;
}

/**
 * Extracts cost, seat count, billing cadence, and annualized spend from text.
 * Supports patterns like "$150/mo", "$15/seat/month for 10 seats", "$2,400/year",
 * "$500 one-time", or "Budget: $3,000 annually".
 *
 * @param {string} text
 * @returns {{
 *   costAmount: number|null,
 *   billingCadence: 'monthly'|'annual'|'one-time'|null,
 *   seatCount: number|null,
 *   perSeat: boolean,
 *   annualizedSpend: number|null
 * }}
 */
export function extractCostDetails(text) {
  const clean = text || '';

  const seatMatch = clean.match(/(\d{1,4})\s*(?:seats?|licenses?|users?)/i);
  const seatCount = seatMatch ? Number.parseInt(seatMatch[1], 10) : null;

  // Match dollar amount with optional per-seat and cadence indicator.
  const pricePattern =
    /\$\s*([\d,]+(?:\.\d{1,2})?)\s*(?:\/\s*(?:seat|user)\s*)?(?:\/\s*(mo|month|yr|year)|per\s+(month|year|seat|user|annum)|annually|annual|yearly|monthly|one[- ]?time)?/gi;

  const matches = [...clean.matchAll(pricePattern)];
  if (matches.length === 0) {
    return {
      costAmount: null,
      billingCadence: null,
      seatCount,
      perSeat: false,
      annualizedSpend: null
    };
  }

  // Prefer matches that explicitly include a cadence or currency near cost keywords.
  let best = matches[0];
  for (const m of matches) {
    if (m[2] || m[3] || /annual|year|month|one[- ]?time/i.test(m[0])) {
      best = m;
      break;
    }
  }

  const rawAmount = Number.parseFloat(best[1].replace(/,/g, ''));
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
    return {
      costAmount: null,
      billingCadence: null,
      seatCount,
      perSeat: false,
      annualizedSpend: null
    };
  }

  const surroundingStart = Math.max(0, (best.index || 0) - 20);
  const surroundingEnd = Math.min(clean.length, (best.index || 0) + best[0].length + 35);
  const contextWindow = clean.slice(surroundingStart, surroundingEnd).toLowerCase();

  let billingCadence = null;
  if (/(\/\s*mo\b|\/\s*month\b|per\s+month|monthly)/i.test(contextWindow)) {
    billingCadence = 'monthly';
  } else if (/(\/\s*yr\b|\/\s*year\b|per\s+year|per\s+annum|annual|annually|yearly)/i.test(contextWindow)) {
    billingCadence = 'annual';
  } else if (/one[- ]?time|setup fee|fixed fee/i.test(contextWindow)) {
    billingCadence = 'one-time';
  }

  const perSeat =
    Boolean(seatCount) &&
    /(\/\s*seat|\/\s*user|per\s+seat|per\s+user|each)/i.test(contextWindow);

  const effectiveBase = perSeat && seatCount ? rawAmount * seatCount : rawAmount;
  let annualizedSpend = null;
  if (billingCadence === 'monthly') {
    annualizedSpend = effectiveBase * 12;
  } else if (billingCadence === 'annual' || billingCadence === 'one-time') {
    annualizedSpend = effectiveBase;
  } else {
    // Cadence omitted: estimate conservatively as one-time/annual while flagging cadence gap.
    annualizedSpend = effectiveBase;
  }

  return {
    costAmount: rawAmount,
    billingCadence,
    seatCount,
    perSeat,
    annualizedSpend
  };
}

/**
 * Extracts structured procurement metadata from a Jira issue.
 *
 * @param {object} issue - Jira REST API v3 issue object.
 * @returns {object} Normalized extracted details.
 */
export function extractRequestDetails(issue) {
  const fields = issue?.fields || {};
  const summary = fields.summary || '';
  const descriptionText = extractTextFromAdf(fields.description);
  const commentsText = (fields.comment?.comments || [])
    .map((c) => extractTextFromAdf(c.body))
    .join(' ');
  const combined = `${summary}\n${descriptionText}\n${commentsText}`;

  const { vendorOrTool, category } = detectVendorAndCategory(summary, descriptionText);
  const cost = extractCostDetails(combined);

  // Business justification check: explicit label/phrase OR substantive multi-word rationale.
  const justificationPatterns = [
    /justification\s*[:\-]/i,
    /business\s+(?:case|need|impact|reason|value)\s*[:\-]?/i,
    /\b(?:because|so that|in order to|to replace|to reduce|to automate|roi|saves?\s+\d+)\b/i
  ];
  const hasExplicitJustification = justificationPatterns.some((re) => re.test(combined));
  const hasRichDescription = descriptionText.split(/\s+/).filter(Boolean).length >= 18;
  const hasBusinessJustification = hasExplicitJustification || hasRichDescription;

  // Owner check: explicit owner/department field OR Jira assignee/reporter.
  const explicitOwnerMatch = combined.match(
    /(?:owner|budget\s*owner|department|team\s*lead|approver)\s*[:\-]\s*([A-Za-z0-9 @._-]{2,40})/i
  );
  const explicitOwner = explicitOwnerMatch ? explicitOwnerMatch[1].split(/[\n,;]/)[0].trim() : null;
  const assigneeName = fields.assignee?.displayName || null;
  const reporterName = fields.reporter?.displayName || null;
  const owner = explicitOwner || assigneeName || null;

  // Security / Legal review check.
  const securityPatterns = [
    /\bsoc\s*2\b/i,
    /\biso\s*27001\b/i,
    /\bgdpr\b/i,
    /\bdpa\b/i,
    /\bpii\b/i,
    /\bsso\b/i,
    /\bsecurity\s*(?:review|approved|cleared|check|questionnaire|status)\b/i,
    /\blegal\s*(?:review|approved|cleared|dpa|msa)\b/i,
    /\bno\s+(?:customer|sensitive|pii)\s+data\b/i
  ];
  const hasSecurityReview = securityPatterns.some((re) => re.test(combined));

  return {
    issueKey: issue?.key || 'UNKNOWN',
    summary,
    descriptionText,
    statusName: fields.status?.name || 'Open',
    projectKey: fields.project?.key || (issue?.key ? issue.key.split('-')[0] : ''),
    projectName: fields.project?.name || '',
    issueType: fields.issuetype?.name || 'Task',
    reporterName,
    assigneeName,
    owner,
    vendorOrTool,
    category,
    ...cost,
    hasBusinessJustification,
    hasSecurityReview,
    labels: fields.labels || []
  };
}

/**
 * Finds duplicate or category-overlapping requests among candidate Jira issues.
 *
 * @param {object} targetDetails - Output from extractRequestDetails() or minimal { issueKey, vendorOrTool, category, summary }.
 * @param {Array<object>} candidateIssues - Other Jira issues to compare against.
 * @param {string} [explicitVendor=''] - Optional vendor override (used by MCP/Rovo search tool).
 * @returns {Array<object>} Matching duplicate/overlap records sorted by confidence.
 */
export function findDuplicateRequests(targetDetails, candidateIssues = [], explicitVendor = '') {
  const targetKey = targetDetails?.issueKey || '';
  const targetVendor = (explicitVendor || targetDetails?.vendorOrTool || '').trim().toLowerCase();
  const targetCategory = (targetDetails?.category || '').trim().toLowerCase();
  const targetSummaryTokens = tokenizeSignificant(targetDetails?.summary || explicitVendor || '');

  const matches = [];

  for (const candidate of candidateIssues) {
    if (!candidate || candidate.key === targetKey) {
      continue;
    }
    const candDetails = extractRequestDetails(candidate);
    const candVendor = (candDetails.vendorOrTool || '').trim().toLowerCase();
    const candCategory = (candDetails.category || '').trim().toLowerCase();
    const candText = `${candDetails.summary} ${candDetails.descriptionText}`.toLowerCase();

    let matchType = null;
    let confidence = 0;
    let reason = '';

    if (targetVendor && candVendor && (candVendor === targetVendor || candVendor.includes(targetVendor) || targetVendor.includes(candVendor))) {
      matchType = 'exact-vendor';
      confidence = 95;
      reason = `Requests the same vendor/tool (${candDetails.vendorOrTool})`;
    } else if (targetVendor && new RegExp(`\\b${escapeRegex(targetVendor)}\\b`, 'i').test(candText)) {
      matchType = 'vendor-mention';
      confidence = 85;
      reason = `Mentions "${explicitVendor || targetDetails.vendorOrTool}" in ticket details`;
    } else if (
      targetCategory &&
      targetCategory !== 'unspecified' &&
      targetCategory !== 'software / vendor' &&
      targetCategory !== 'vendor / service' &&
      candCategory === targetCategory
    ) {
      matchType = 'category-overlap';
      confidence = 65;
      reason = `Overlapping tool category (${candDetails.category}: ${candDetails.vendorOrTool || 'tool'})`;
    } else if (targetSummaryTokens.length >= 2) {
      const candTokens = new Set(tokenizeSignificant(candDetails.summary));
      const shared = targetSummaryTokens.filter((t) => candTokens.has(t));
      if (shared.length >= 2) {
        matchType = 'keyword-overlap';
        confidence = 55;
        reason = `Shared request keywords: ${shared.join(', ')}`;
      }
    }

    if (matchType) {
      matches.push({
        issueKey: candDetails.issueKey,
        summary: candDetails.summary,
        statusName: candDetails.statusName,
        vendorOrTool: candDetails.vendorOrTool,
        annualizedSpend: candDetails.annualizedSpend,
        owner: candDetails.owner || candDetails.reporterName || 'Unassigned',
        matchType,
        confidence,
        reason
      });
    }
  }

  return matches.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Extracts significant lowercase non-stopword tokens for fuzzy title overlap detection.
 *
 * @param {string} text
 * @returns {string[]}
 */
function tokenizeSignificant(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/**
 * Selects the applicable approval tier from policy based on annualized spend.
 *
 * @param {number|null} annualizedSpend
 * @param {object} policyContext
 * @returns {object}
 */
export function resolveApprovalTier(annualizedSpend, policyContext = DEFAULT_PROCUREMENT_POLICY) {
  const tiers = policyContext?.tiers || DEFAULT_PROCUREMENT_POLICY.tiers;
  if (typeof annualizedSpend !== 'number' || Number.isNaN(annualizedSpend)) {
    return {
      id: 'tier-unknown',
      name: 'Pending Cost Clarification',
      approvers: ['Requester must supply cost & billing cadence before routing']
    };
  }
  for (const tier of tiers) {
    if (annualizedSpend <= tier.maxAnnualSpend) {
      return tier;
    }
  }
  return tiers[tiers.length - 1];
}

/**
 * Evaluates an issue against policy, completeness rules, duplicates, and Teamwork Graph context
 * to produce the Green / Yellow / Red Readiness Score and structured checklist.
 *
 * @param {object} params
 * @param {object} params.issue - Target Jira issue.
 * @param {Array<object>} [params.relatedIssues=[]] - Candidate Jira issues for duplicate detection.
 * @param {object} [params.policyContext=DEFAULT_PROCUREMENT_POLICY] - Parsed Confluence policy context.
 * @param {object|null} [params.teamworkContext=null] - Optional Teamwork Graph enrichment.
 * @returns {object} Complete ApproveFlow readiness evaluation.
 */
export function evaluateRequestReadiness({
  issue,
  relatedIssues = [],
  policyContext = DEFAULT_PROCUREMENT_POLICY,
  teamworkContext = null
}) {
  const details = extractRequestDetails(issue);
  const duplicates = findDuplicateRequests(details, relatedIssues);
  const tier = resolveApprovalTier(details.annualizedSpend, policyContext);

  const combinedTextLower = `${details.summary} ${details.descriptionText}`.toLowerCase();
  const restrictedMatch = (policyContext.restrictedKeywords || []).find((kw) =>
    combinedTextLower.includes(kw.toLowerCase())
  );

  const checks = [];
  let score = 0;

  // 1. Vendor / Tool Name (20 pts)
  if (details.vendorOrTool) {
    score += 20;
    checks.push({
      id: 'vendor',
      label: 'Vendor / Tool Identified',
      passed: true,
      severity: 'info',
      points: 20,
      maxPoints: 20,
      message: `${details.vendorOrTool} (${details.category})`
    });
  } else {
    checks.push({
      id: 'vendor',
      label: 'Vendor / Tool Identified',
      passed: false,
      severity: 'blocker',
      points: 0,
      maxPoints: 20,
      message: 'Missing vendor, contractor, or software tool name.'
    });
  }

  // 2. Cost & Billing Cadence (20 pts)
  if (details.costAmount && details.billingCadence) {
    score += 20;
    checks.push({
      id: 'cost',
      label: 'Cost & Billing Cadence',
      passed: true,
      severity: 'info',
      points: 20,
      maxPoints: 20,
      message: `$${details.costAmount.toLocaleString('en-US')} (${details.billingCadence}) — est. $${Math.round(details.annualizedSpend).toLocaleString('en-US')}/yr`
    });
  } else if (details.costAmount) {
    score += 10;
    checks.push({
      id: 'cost',
      label: 'Cost & Billing Cadence',
      passed: false,
      severity: 'warning',
      points: 10,
      maxPoints: 20,
      message: `Amount $${details.costAmount.toLocaleString('en-US')} found, but billing cadence (monthly/annual/one-time) is unclear.`
    });
  } else {
    checks.push({
      id: 'cost',
      label: 'Cost & Billing Cadence',
      passed: false,
      severity: 'blocker',
      points: 0,
      maxPoints: 20,
      message: 'Missing cost estimate and billing cadence (e.g., $150/mo or $1,800/yr).'
    });
  }

  // 3. Business Justification (20 pts)
  if (details.hasBusinessJustification) {
    score += 20;
    checks.push({
      id: 'justification',
      label: 'Business Justification',
      passed: true,
      severity: 'info',
      points: 20,
      maxPoints: 20,
      message: 'Clear business rationale or measurable team need documented.'
    });
  } else {
    checks.push({
      id: 'justification',
      label: 'Business Justification',
      passed: false,
      severity: 'warning',
      points: 0,
      maxPoints: 20,
      message: 'Missing business justification / expected ROI or workflow impact.'
    });
  }

  // 4. Owner / Accountability (15 pts)
  if (details.owner) {
    score += 15;
    checks.push({
      id: 'owner',
      label: 'Business Owner Assigned',
      passed: true,
      severity: 'info',
      points: 15,
      maxPoints: 15,
      message: `Owner: ${details.owner}`
    });
  } else {
    checks.push({
      id: 'owner',
      label: 'Business Owner Assigned',
      passed: false,
      severity: 'warning',
      points: 0,
      maxPoints: 15,
      message: 'No assignee or named budget owner specified.'
    });
  }

  // 5. Security, Legal & Policy Compliance (25 pts)
  const securityThreshold = policyContext.securityReviewThresholdAnnual ?? 1000;
  const requiresSecurityReview =
    typeof details.annualizedSpend === 'number' && details.annualizedSpend >= securityThreshold;

  if (restrictedMatch) {
    checks.push({
      id: 'policy-security',
      label: 'Policy & Security Compliance',
      passed: false,
      severity: 'blocker',
      points: 0,
      maxPoints: 25,
      message: `Policy restriction triggered: contains restricted term "${restrictedMatch}".`
    });
  } else if (requiresSecurityReview && !details.hasSecurityReview) {
    score += 10;
    checks.push({
      id: 'policy-security',
      label: 'Policy & Security Compliance',
      passed: false,
      severity: 'blocker',
      points: 10,
      maxPoints: 25,
      message: `Est. annual spend ($${Math.round(details.annualizedSpend).toLocaleString('en-US')}) meets/exceeds $${securityThreshold.toLocaleString('en-US')}/yr threshold — requires Security/DPA/SOC2 confirmation.`
    });
  } else if (!requiresSecurityReview && !details.hasSecurityReview) {
    score += 20;
    checks.push({
      id: 'policy-security',
      label: 'Policy & Security Compliance',
      passed: true,
      severity: 'info',
      points: 20,
      maxPoints: 25,
      message: `Below $${securityThreshold.toLocaleString('en-US')}/yr InfoSec threshold (add SOC2/SSO note if handling customer data).`
    });
  } else {
    score += 25;
    checks.push({
      id: 'policy-security',
      label: 'Policy & Security Compliance',
      passed: true,
      severity: 'info',
      points: 25,
      maxPoints: 25,
      message: 'Security / legal compliance context documented.'
    });
  }

  // Duplicate penalty & alert check
  const exactDuplicates = duplicates.filter((d) => d.matchType === 'exact-vendor' || d.matchType === 'vendor-mention');
  const potentialDuplicateSpend = duplicates.reduce((sum, dup) => {
    const spend = typeof dup.annualizedSpend === 'number' ? dup.annualizedSpend : (details.annualizedSpend || 0);
    return sum + spend;
  }, 0);

  if (exactDuplicates.length > 0) {
    score = Math.max(0, score - 15);
    checks.push({
      id: 'duplicates',
      label: 'Duplicate Tool Check',
      passed: false,
      severity: 'warning',
      points: -15,
      maxPoints: 0,
      message: `${exactDuplicates.length} existing request(s) found for ${details.vendorOrTool} (${exactDuplicates.map((d) => d.issueKey).join(', ')}). Consider seat consolidation.`
    });
  } else if (duplicates.length > 0) {
    score = Math.max(0, score - 5);
    checks.push({
      id: 'duplicates',
      label: 'Duplicate Tool Check',
      passed: false,
      severity: 'warning',
      points: -5,
      maxPoints: 0,
      message: `${duplicates.length} category-overlapping request(s) found (${duplicates.map((d) => d.issueKey).join(', ')}).`
    });
  } else {
    checks.push({
      id: 'duplicates',
      label: 'Duplicate Tool Check',
      passed: true,
      severity: 'info',
      points: 0,
      maxPoints: 0,
      message: 'No duplicate vendor or overlapping tool requests found in Jira.'
    });
  }

  score = Math.max(0, Math.min(100, score));

  const hasBlocker = checks.some((c) => !c.passed && c.severity === 'blocker');
  let status = 'GREEN';
  if (score < 50 || hasBlocker && score < 70 || Boolean(restrictedMatch)) {
    status = 'RED';
  } else if (score < 80 || hasBlocker || exactDuplicates.length > 0) {
    status = 'YELLOW';
  }

  const missingItems = checks.filter((c) => !c.passed).map((c) => `${c.label}: ${c.message}`);

  let recommendedNextStep = '';
  if (status === 'GREEN') {
    recommendedNextStep = `Ready to route for ${tier.name} sign-off (${tier.approvers.join(', ')}).`;
  } else if (status === 'YELLOW') {
    recommendedNextStep = `Post a clarification checklist on ${details.issueKey} to resolve ${missingItems.length} item(s) before ${tier.name} approval.`;
  } else {
    recommendedNextStep = `Blocked: request lacks mandatory procurement details or triggers a policy blocker. Request updates from ${details.reporterName || 'the requester'} before review.`;
  }

  return {
    issueKey: details.issueKey,
    summary: details.summary,
    status,
    score,
    tier,
    details,
    checks,
    missingItems,
    duplicates,
    potentialDuplicateSpend,
    policySummary: {
      source: policyContext.source,
      matchedPages: policyContext.matchedPages || [],
      rulesSummary: policyContext.rulesSummary || [],
      securityReviewThresholdAnnual: securityThreshold
    },
    teamworkContext: teamworkContext || {
      available: false,
      insights: [],
      note: 'Teamwork Graph cross-team context not queried.'
    },
    recommendedNextStep
  };
}
