/**
 * Confluence procurement & software approval policy parser.
 *
 * Reads Confluence pages (when available) and extracts approval tiers, spend
 * thresholds, security review requirements, and restricted/duplicate tool rules.
 * Falls back cleanly to sensible enterprise procurement defaults if no policy
 * page has been published in Confluence yet.
 */

/**
 * Default company software/vendor procurement policy used when Confluence has
 * no explicit policy page or when a Confluence policy page omits a threshold.
 */
export const DEFAULT_PROCUREMENT_POLICY = {
  source: 'default-policy',
  autoApproveMaxAnnual: 500,
  securityReviewThresholdAnnual: 1000,
  executiveApprovalThresholdAnnual: 5000,
  requireOwner: true,
  requireBusinessJustification: true,
  duplicateCheckEnabled: true,
  restrictedKeywords: ['crypto', 'personal gift', 'unlicensed', 'gambling'],
  tiers: [
    {
      id: 'tier-1',
      name: 'Fast-Track (< $500/yr)',
      maxAnnualSpend: 500,
      approvers: ['Team Lead']
    },
    {
      id: 'tier-2',
      name: 'Standard Finance ($500 - $4,999/yr)',
      maxAnnualSpend: 4999,
      approvers: ['Department Manager', 'Finance Ops', 'Security Review (if >= $1,000/yr)']
    },
    {
      id: 'tier-3',
      name: 'Executive & Legal (>= $5,000/yr)',
      maxAnnualSpend: Number.POSITIVE_INFINITY,
      approvers: ['VP / Department Head', 'Finance', 'InfoSec', 'Legal']
    }
  ]
};

/**
 * Strips Confluence storage XHTML/HTML tags and decodes common entities into plain text.
 *
 * @param {string} storageValue - Confluence storage-format HTML/XML string.
 * @returns {string} Clean readable text.
 */
export function stripHtmlAndStorage(storageValue) {
  if (!storageValue || typeof storageValue !== 'string') {
    return '';
  }
  return storageValue
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses a numeric dollar string like "$1,500" or "5000" into a number.
 *
 * @param {string} raw
 * @returns {number|null}
 */
function parseDollarNumber(raw) {
  if (!raw) return null;
  const cleaned = raw.replace(/[$,\s]/g, '');
  const value = Number.parseFloat(cleaned);
  return Number.isFinite(value) ? value : null;
}

/**
 * Scores whether a Confluence page looks like a procurement, software, vendor,
 * security, or budget approval policy page.
 *
 * @param {string} title
 * @param {string} text
 * @returns {number} Relevance score (0 means unrelated).
 */
function scorePolicyPageRelevance(title, text) {
  const haystack = `${title} ${text}`.toLowerCase();
  const keywords = [
    'procurement',
    'software request',
    'vendor',
    'approval policy',
    'budget',
    'purchasing',
    'saas',
    'security review',
    'legal review',
    'tool request'
  ];

  let hits = 0;
  for (const kw of keywords) {
    if (haystack.includes(kw)) {
      hits += title.toLowerCase().includes(kw) ? 3 : 1;
    }
  }
  return hits;
}

/**
 * Extracts explicit spend thresholds from policy text if mentioned, such as:
 * - "Auto-approve under $500"
 * - "Security review required over $1,000"
 * - "Executive / VP / Legal approval above $5,000"
 *
 * @param {string} combinedText
 * @returns {object} Partial threshold overrides discovered in Confluence text.
 */
function extractThresholdsFromPolicyText(combinedText) {
  const overrides = {};

  const autoMatch = combinedText.match(
    /(?:auto[- ]?approve|fast[- ]?track)[^.\n]{0,60}?\$?([\d,]+(?:\.\d{1,2})?)/i
  );
  if (autoMatch) {
    const val = parseDollarNumber(autoMatch[1]);
    if (val !== null && val > 0) overrides.autoApproveMaxAnnual = val;
  }

  const securityMatch = combinedText.match(
    /(?:security|infosec|soc\s*2)[^.\n]{0,70}?(?:above|over|>=|>|exceeding|at least)\s*\$?([\d,]+(?:\.\d{1,2})?)/i
  );
  if (securityMatch) {
    const val = parseDollarNumber(securityMatch[1]);
    if (val !== null && val > 0) overrides.securityReviewThresholdAnnual = val;
  }

  const execMatch = combinedText.match(
    /(?:executive|vp|legal|cfo)[^.\n]{0,70}?(?:above|over|>=|>|exceeding|at least)\s*\$?([\d,]+(?:\.\d{1,2})?)/i
  );
  if (execMatch) {
    const val = parseDollarNumber(execMatch[1]);
    if (val !== null && val > 0) overrides.executiveApprovalThresholdAnnual = val;
  }

  return overrides;
}

/**
 * Builds a structured policy context from Confluence v2 page objects.
 *
 * @param {Array<object>} pages - Confluence pages from `/wiki/api/v2/pages`.
 * @param {string} [topicFilter=''] - Optional topic keyword to prioritize pages.
 * @returns {object} Active policy configuration + matched Confluence pages metadata.
 */
export function parseConfluencePolicyPages(pages = [], topicFilter = '') {
  const normalizedTopic = (topicFilter || '').trim().toLowerCase();
  const candidates = [];

  for (const page of pages) {
    const title = page.title || 'Untitled Page';
    const rawBody = page.body?.storage?.value || page.body?.value || '';
    const plainText = stripHtmlAndStorage(rawBody);
    const relevance = scorePolicyPageRelevance(title, plainText);
    const topicMatch =
      normalizedTopic &&
      (`${title} ${plainText}`.toLowerCase().includes(normalizedTopic));

    if (relevance > 0 || topicMatch) {
      candidates.push({
        id: String(page.id || ''),
        title,
        status: page.status || 'current',
        webUrl: page._links?.webui || '',
        relevance: relevance + (topicMatch ? 4 : 0),
        excerpt: plainText.slice(0, 360),
        plainText
      });
    }
  }

  candidates.sort((a, b) => b.relevance - a.relevance);

  if (candidates.length === 0) {
    return {
      ...DEFAULT_PROCUREMENT_POLICY,
      matchedPages: [],
      rulesSummary: [
        `Fast-track approval under $${DEFAULT_PROCUREMENT_POLICY.autoApproveMaxAnnual}/yr`,
        `Security & data privacy review required at or above $${DEFAULT_PROCUREMENT_POLICY.securityReviewThresholdAnnual}/yr`,
        `Executive, Finance, InfoSec & Legal sign-off required at or above $${DEFAULT_PROCUREMENT_POLICY.executiveApprovalThresholdAnnual}/yr`,
        'All requests must specify Vendor/Tool, Cost & Cadence, Business Justification, and Owner'
      ]
    };
  }

  const combinedText = candidates.map((p) => `${p.title}\n${p.plainText}`).join('\n');
  const overrides = extractThresholdsFromPolicyText(combinedText);

  const autoMax = overrides.autoApproveMaxAnnual ?? DEFAULT_PROCUREMENT_POLICY.autoApproveMaxAnnual;
  const secThreshold =
    overrides.securityReviewThresholdAnnual ??
    DEFAULT_PROCUREMENT_POLICY.securityReviewThresholdAnnual;
  const execThreshold =
    overrides.executiveApprovalThresholdAnnual ??
    DEFAULT_PROCUREMENT_POLICY.executiveApprovalThresholdAnnual;

  return {
    source: 'confluence',
    autoApproveMaxAnnual: autoMax,
    securityReviewThresholdAnnual: secThreshold,
    executiveApprovalThresholdAnnual: execThreshold,
    requireOwner: true,
    requireBusinessJustification: true,
    duplicateCheckEnabled: true,
    restrictedKeywords: DEFAULT_PROCUREMENT_POLICY.restrictedKeywords,
    tiers: [
      {
        id: 'tier-1',
        name: `Fast-Track (< $${autoMax.toLocaleString('en-US')}/yr)`,
        maxAnnualSpend: autoMax,
        approvers: ['Team Lead']
      },
      {
        id: 'tier-2',
        name: `Standard Finance ($${autoMax.toLocaleString('en-US')} - $${Math.max(autoMax, execThreshold - 1).toLocaleString('en-US')}/yr)`,
        maxAnnualSpend: Math.max(autoMax, execThreshold - 1),
        approvers: [
          'Department Manager',
          'Finance Ops',
          `Security Review (if >= $${secThreshold.toLocaleString('en-US')}/yr)`
        ]
      },
      {
        id: 'tier-3',
        name: `Executive & Legal (>= $${execThreshold.toLocaleString('en-US')}/yr)`,
        maxAnnualSpend: Number.POSITIVE_INFINITY,
        approvers: ['VP / Department Head', 'Finance', 'InfoSec', 'Legal']
      }
    ],
    matchedPages: candidates.map(({ plainText, ...summary }) => summary),
    rulesSummary: [
      `Policy sourced from Confluence (${candidates.map((c) => c.title).slice(0, 3).join(', ')})`,
      `Fast-track approval under $${autoMax.toLocaleString('en-US')}/yr`,
      `Security review required at or above $${secThreshold.toLocaleString('en-US')}/yr`,
      `Executive & Legal review required at or above $${execThreshold.toLocaleString('en-US')}/yr`
    ]
  };
}
