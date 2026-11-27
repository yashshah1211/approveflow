/**
 * Utilities for working with Atlassian Document Format (ADF) in Jira Cloud.
 *
 * Jira Cloud REST API v3 returns issue descriptions and comments as ADF JSON trees
 * and expects comments to be submitted in ADF format. These helpers convert ADF
 * into plain text for analysis and build structured ADF review comments.
 */

/**
 * Recursively extracts readable plain text from a Jira description or comment.
 * Handles both ADF objects and legacy plain-string payloads safely.
 *
 * @param {unknown} node - ADF document node, string, or nullish value.
 * @returns {string} Normalized plain-text representation.
 */
export function extractTextFromAdf(node) {
  if (!node) {
    return '';
  }
  if (typeof node === 'string') {
    return node.trim();
  }
  if (Array.isArray(node)) {
    return node.map(extractTextFromAdf).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }
  if (typeof node !== 'object') {
    return '';
  }

  const parts = [];
  if (typeof node.text === 'string') {
    parts.push(node.text);
  }
  if (node.type === 'hardBreak') {
    parts.push('\n');
  }
  if (node.attrs && typeof node.attrs.text === 'string') {
    parts.push(node.attrs.text);
  }
  if (Array.isArray(node.content)) {
    const childText = node.content.map(extractTextFromAdf).filter(Boolean).join(' ');
    if (childText) {
      parts.push(childText);
    }
  }

  // Preserve paragraph/list boundaries cleanly while normalizing excess whitespace.
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Formats a USD currency amount for display in comments and summaries.
 *
 * @param {number|null|undefined} amount - Dollar amount.
 * @returns {string} Formatted currency string (e.g. "$1,800") or "Not specified".
 */
export function formatCurrency(amount) {
  if (typeof amount !== 'number' || Number.isNaN(amount)) {
    return 'Not specified';
  }
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

/**
 * Maps readiness status to an Atlassian ADF panel type for visual emphasis.
 *
 * @param {'GREEN'|'YELLOW'|'RED'} status
 * @returns {'success'|'warning'|'error'}
 */
function getPanelType(status) {
  if (status === 'GREEN') return 'success';
  if (status === 'YELLOW') return 'warning';
  return 'error';
}

/**
 * Creates a single ADF text paragraph node.
 *
 * @param {string} text
 * @param {boolean} [bold=false]
 * @returns {object}
 */
function textParagraph(text, bold = false) {
  const textNode = { type: 'text', text };
  if (bold) {
    textNode.marks = [{ type: 'strong' }];
  }
  return {
    type: 'paragraph',
    content: [textNode]
  };
}

/**
 * Builds a structured Atlassian Document Format (ADF) comment summarizing
 * ApproveFlow's readiness score, missing details, duplicate alerts, and policy tier.
 *
 * @param {object} analysis - Result object from evaluateRequestReadiness().
 * @param {string} [reviewerNote=''] - Optional custom note from the reviewer or Rovo agent.
 * @returns {object} Valid ADF document ready for POST /rest/api/3/issue/{key}/comment.
 */
export function buildReviewChecklistAdf(analysis, reviewerNote = '') {
  const statusLabel =
    analysis.status === 'GREEN'
      ? 'GREEN - Ready for Approval'
      : analysis.status === 'YELLOW'
        ? 'YELLOW - Needs Clarification'
        : 'RED - Blocked / Missing Critical Details';

  const summaryLine =
    `Score: ${analysis.score}/100 | ` +
    `Vendor: ${analysis.details.vendorOrTool || 'Unspecified'} | ` +
    `Est. Annual Spend: ${formatCurrency(analysis.details.annualizedSpend)} | ` +
    `Approval Tier: ${analysis.tier.name}`;

  const checklistItems = analysis.checks.map((check) => {
    const icon = check.passed ? '[PASS]' : check.severity === 'blocker' ? '[BLOCKER]' : '[WARN]';
    return {
      type: 'listItem',
      content: [textParagraph(`${icon} ${check.label}: ${check.message}`)]
    };
  });

  const content = [
    {
      type: 'panel',
      attrs: { panelType: getPanelType(analysis.status) },
      content: [
        textParagraph(`ApproveFlow Readiness Review: ${statusLabel}`, true),
        textParagraph(summaryLine)
      ]
    },
    {
      type: 'heading',
      attrs: { level: 3 },
      content: [{ type: 'text', text: 'Readiness Checklist' }]
    },
    {
      type: 'bulletList',
      content: checklistItems
    }
  ];

  if (analysis.duplicates && analysis.duplicates.length > 0) {
    content.push({
      type: 'heading',
      attrs: { level: 3 },
      content: [{ type: 'text', text: 'Potential Duplicate / Overlapping Requests' }]
    });
    content.push({
      type: 'bulletList',
      content: analysis.duplicates.slice(0, 5).map((dup) => ({
        type: 'listItem',
        content: [
          textParagraph(
            `${dup.issueKey} (${dup.statusName}): ${dup.summary} — ${dup.reason}`
          )
        ]
      }))
    });
  }

  content.push({
    type: 'heading',
    attrs: { level: 3 },
    content: [{ type: 'text', text: 'Recommended Next Step' }]
  });
  content.push(textParagraph(analysis.recommendedNextStep));

  if (reviewerNote && reviewerNote.trim()) {
    content.push({
      type: 'heading',
      attrs: { level: 3 },
      content: [{ type: 'text', text: 'Reviewer Note' }]
    });
    content.push(textParagraph(reviewerNote.trim()));
  }

  return {
    type: 'doc',
    version: 1,
    content
  };
}
