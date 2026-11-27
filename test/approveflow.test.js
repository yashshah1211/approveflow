import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildReviewChecklistAdf, extractTextFromAdf } from '../src/core/adf.js';
import {
  DEFAULT_PROCUREMENT_POLICY,
  parseConfluencePolicyPages,
  stripHtmlAndStorage
} from '../src/core/policy.js';
import {
  evaluateRequestReadiness,
  extractCostDetails,
  extractRequestDetails,
  findDuplicateRequests,
  isProcurementLikeIssue
} from '../src/core/scoring.js';

describe('ADF utilities', () => {
  it('extracts normalized plain text from nested ADF nodes', () => {
    const adf = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Buy 10 seats of Figma at $150/mo.' }]
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Business Justification: Consolidate design reviews.' }]
                }
              ]
            }
          ]
        }
      ]
    };

    const text = extractTextFromAdf(adf);
    assert.match(text, /Buy 10 seats of Figma at \$150\/mo\./);
    assert.match(text, /Business Justification: Consolidate design reviews\./);
  });

  it('builds a valid ADF checklist comment with duplicates and reviewer note', () => {
    const analysis = {
      issueKey: 'PROC-10',
      status: 'YELLOW',
      score: 70,
      tier: { name: 'Standard Finance ($500 - $4,999/yr)', approvers: ['Finance Ops'] },
      details: { vendorOrTool: 'Figma', annualizedSpend: 1800 },
      checks: [
        { id: 'vendor', label: 'Vendor / Tool Identified', passed: true, severity: 'info', message: 'Figma (Design)' },
        { id: 'policy-security', label: 'Policy & Security Compliance', passed: false, severity: 'blocker', message: 'SOC2 missing' }
      ],
      duplicates: [
        { issueKey: 'PROC-4', statusName: 'In Review', summary: 'Figma seats for Marketing', reason: 'Same vendor' }
      ],
      recommendedNextStep: 'Attach SOC2 and confirm seat consolidation.'
    };

    const doc = buildReviewChecklistAdf(analysis, 'Please confirm before Friday.');
    assert.equal(doc.type, 'doc');
    assert.equal(doc.version, 1);
    assert.equal(doc.content[0].type, 'panel');
    assert.equal(doc.content[0].attrs.panelType, 'warning');
    const serialized = JSON.stringify(doc);
    assert.match(serialized, /PROC-4/);
    assert.match(serialized, /Please confirm before Friday\./);
  });
});

describe('Confluence policy parsing', () => {
  it('strips Confluence storage XHTML cleanly', () => {
    const html = '<h2>Procurement Policy</h2><p>Auto-approve under $400/yr.&nbsp;Security &amp; Legal review above $2,000/yr.</p>';
    const text = stripHtmlAndStorage(html);
    assert.equal(text, 'Procurement Policy Auto-approve under $400/yr. Security & Legal review above $2,000/yr.');
  });

  it('extracts custom thresholds from matching Confluence policy pages', () => {
    const pages = [
      {
        id: '101',
        title: 'Software & Vendor Procurement Policy',
        status: 'current',
        _links: { webui: '/spaces/OPS/pages/101' },
        body: {
          storage: {
            value:
              '<p>Fast-track auto-approve under $300/yr. InfoSec SOC2 security review required over $1,500/yr. Executive VP &amp; Legal approval above $7,500/yr.</p>'
          }
        }
      },
      {
        id: '102',
        title: 'Office Snack Menu',
        body: { storage: { value: '<p>Bagels on Tuesdays.</p>' } }
      }
    ];

    const policy = parseConfluencePolicyPages(pages);
    assert.equal(policy.source, 'confluence');
    assert.equal(policy.autoApproveMaxAnnual, 300);
    assert.equal(policy.securityReviewThresholdAnnual, 1500);
    assert.equal(policy.executiveApprovalThresholdAnnual, 7500);
    assert.equal(policy.matchedPages.length, 1);
    assert.equal(policy.matchedPages[0].title, 'Software & Vendor Procurement Policy');
  });

  it('falls back to default policy when no Confluence pages match', () => {
    const policy = parseConfluencePolicyPages([]);
    assert.equal(policy.source, 'default-policy');
    assert.equal(policy.autoApproveMaxAnnual, DEFAULT_PROCUREMENT_POLICY.autoApproveMaxAnnual);
    assert.equal(policy.matchedPages.length, 0);
  });
});

describe('Cost, vendor extraction, and duplicate detection', () => {
  it('calculates annualized spend for monthly, per-seat, and annual patterns', () => {
    const monthly = extractCostDetails('Buy 10 seats of Figma at $150/mo');
    assert.equal(monthly.costAmount, 150);
    assert.equal(monthly.billingCadence, 'monthly');
    assert.equal(monthly.seatCount, 10);
    assert.equal(monthly.perSeat, false);
    assert.equal(monthly.annualizedSpend, 1800);

    const perSeat = extractCostDetails('Requesting 8 licenses at $20/seat/month');
    assert.equal(perSeat.seatCount, 8);
    assert.equal(perSeat.perSeat, true);
    assert.equal(perSeat.annualizedSpend, 1920);

    const annual = extractCostDetails('Annual renewal quote is $6,000/yr');
    assert.equal(annual.billingCadence, 'annual');
    assert.equal(annual.annualizedSpend, 6000);
  });

  it('flags exact vendor duplicates and excludes the target issue itself', () => {
    const targetIssue = {
      key: 'PROC-12',
      fields: {
        summary: 'Buy 10 seats of Figma at $150/mo',
        description: 'Design team needs collaborative prototyping.',
        status: { name: 'To Do' },
        issuetype: { name: 'Task' },
        labels: []
      }
    };

    const candidates = [
      targetIssue,
      {
        key: 'PROC-5',
        fields: {
          summary: 'Figma Enterprise renewal for Product Design',
          description: 'Annual Figma subscription $3,600/yr.',
          status: { name: 'In Progress' },
          issuetype: { name: 'Task' },
          labels: []
        }
      },
      {
        key: 'PROC-7',
        fields: {
          summary: 'Adobe Creative Cloud seats for Brand',
          description: 'Need 3 Adobe seats at $180/mo.',
          status: { name: 'To Do' },
          issuetype: { name: 'Task' },
          labels: []
        }
      }
    ];

    const targetDetails = extractRequestDetails(targetIssue);
    const duplicates = findDuplicateRequests(targetDetails, candidates);

    assert.equal(duplicates.length, 2);
    assert.equal(duplicates[0].issueKey, 'PROC-5');
    assert.equal(duplicates[0].matchType, 'exact-vendor');
    assert.equal(duplicates[1].issueKey, 'PROC-7');
    assert.equal(duplicates[1].matchType, 'category-overlap');
  });

  it('recognizes procurement-like Jira issues accurately', () => {
    assert.equal(
      isProcurementLikeIssue({
        fields: { summary: 'Buy 10 seats of Figma at $150/mo', description: null, labels: [] }
      }),
      true
    );
    assert.equal(
      isProcurementLikeIssue({
        fields: { summary: 'Fix CSS alignment on login button', description: null, labels: ['bug'] }
      }),
      false
    );
  });
});

describe('Readiness scoring engine', () => {
  it('scores a complete, non-duplicate request with security review as GREEN', () => {
    const issue = {
      key: 'PROC-20',
      fields: {
        summary: 'Buy 10 seats of Figma at $150/mo',
        description: {
          type: 'doc',
          version: 1,
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Business Justification: Consolidates UI prototyping to reduce design handoff time by 30%. Owner: Maya Lin. Security review: Vendor is SOC2 Type II certified with SSO enabled.'
                }
              ]
            }
          ]
        },
        status: { name: 'To Do' },
        issuetype: { name: 'Task' },
        assignee: { displayName: 'Maya Lin' },
        reporter: { displayName: 'Alex Rivera' },
        project: { key: 'PROC', name: 'Procurement' },
        labels: ['software']
      }
    };

    const result = evaluateRequestReadiness({
      issue,
      relatedIssues: [issue],
      policyContext: DEFAULT_PROCUREMENT_POLICY
    });

    assert.equal(result.status, 'GREEN');
    assert.equal(result.score, 100);
    assert.equal(result.missingItems.length, 0);
    assert.equal(result.details.annualizedSpend, 1800);
  });

  it('scores an incomplete high-spend request missing cost, justification, and security as RED', () => {
    const issue = {
      key: 'PROC-21',
      fields: {
        summary: 'Need a new analytics tool ASAP',
        description: 'Please approve soon.',
        status: { name: 'To Do' },
        issuetype: { name: 'Task' },
        reporter: { displayName: 'Sam Patel' },
        project: { key: 'PROC', name: 'Procurement' },
        labels: []
      }
    };

    const result = evaluateRequestReadiness({
      issue,
      relatedIssues: [issue],
      policyContext: DEFAULT_PROCUREMENT_POLICY
    });

    assert.equal(result.status, 'RED');
    assert.ok(result.score < 50);
    assert.ok(result.missingItems.length >= 3);
  });

  it('downgrades an otherwise complete request to YELLOW when an exact duplicate exists', () => {
    const issue = {
      key: 'PROC-22',
      fields: {
        summary: 'Purchase Cursor seats for Mobile team at $40/mo',
        description:
          'Business Justification: Improve PR velocity for iOS team. Owner: Priya Nair. Security: SOC2 reviewed.',
        status: { name: 'To Do' },
        issuetype: { name: 'Task' },
        assignee: { displayName: 'Priya Nair' },
        labels: []
      }
    };
    const duplicate = {
      key: 'PROC-8',
      fields: {
        summary: 'Cursor Pro licenses for Backend team at $200/mo',
        description: 'Already active subscription.',
        status: { name: 'Approved' },
        issuetype: { name: 'Task' },
        labels: []
      }
    };

    const result = evaluateRequestReadiness({
      issue,
      relatedIssues: [issue, duplicate],
      policyContext: DEFAULT_PROCUREMENT_POLICY
    });

    assert.equal(result.status, 'YELLOW');
    assert.equal(result.duplicates.length, 1);
    assert.equal(result.duplicates[0].issueKey, 'PROC-8');
  });
});
