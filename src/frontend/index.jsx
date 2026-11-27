import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Link,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  TagGroup,
  Text,
  TextArea,
  xcss
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { formatUsd, getStatusTheme } from './utils';

const cardStyle = xcss({
  backgroundColor: 'color.background.neutral.subtle',
  padding: 'space.150',
  borderRadius: 'border.radius.100',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border'
});

const summaryBarStyle = xcss({
  backgroundColor: 'color.background.neutral',
  padding: 'space.150',
  borderRadius: 'border.radius.100'
});

/**
 * ApproveFlow Ticket Readiness Panel (`jira:issuePanel`).
 * Evaluates the open Jira request against Confluence procurement policies,
 * Jira duplicate requests, and Teamwork Graph context.
 */
const IssueReadinessPanel = () => {
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [postingComment, setPostingComment] = useState(false);
  const [commentModalOpen, setCommentModalOpen] = useState(false);
  const [reviewerNote, setReviewerNote] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [error, setError] = useState('');

  const loadAnalysis = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');
      const result = await invoke('analyzeCurrentIssue');
      setAnalysis(result);
    } catch (err) {
      setError(err?.message || 'Unable to analyze this Jira issue.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAnalysis(false);
  }, [loadAnalysis]);

  const handlePostComment = async (customNote = '') => {
    if (!analysis?.issueKey) return;
    try {
      setPostingComment(true);
      setFeedback(null);
      const res = await invoke('postChecklistComment', {
        issueKey: analysis.issueKey,
        reviewerNote: customNote
      });
      setCommentModalOpen(false);
      setReviewerNote('');
      setFeedback({
        appearance: 'success',
        text: `Structured readiness checklist comment posted to ${res.issueKey} (${res.status} - ${res.score}/100).`
      });
    } catch (err) {
      setFeedback({
        appearance: 'error',
        text: `Failed to post comment: ${err?.message || 'Unknown error'}`
      });
    } finally {
      setPostingComment(false);
    }
  };

  if (loading) {
    return (
      <Box padding="space.200">
        <Inline space="space.150" alignBlock="center">
          <Spinner size="medium" />
          <Text>Evaluating request readiness, Jira duplicates, and Confluence policies...</Text>
        </Inline>
      </Box>
    );
  }

  if (error) {
    return (
      <Stack space="space.150">
        <SectionMessage appearance="error" title="ApproveFlow could not load this issue">
          <Text>{error}</Text>
        </SectionMessage>
        <Button appearance="primary" onClick={() => loadAnalysis(true)}>
          Retry Analysis
        </Button>
      </Stack>
    );
  }

  if (!analysis) {
    return null;
  }

  const theme = getStatusTheme(analysis.status);
  const details = analysis.details || {};
  const checklistHead = {
    cells: [
      { key: 'check', content: 'Check' },
      { key: 'status', content: 'Status' },
      { key: 'finding', content: 'Finding' }
    ]
  };
  const checklistRows = (analysis.checks || []).map((check) => ({
    key: check.id,
    cells: [
      { key: 'check', content: <Text weight="semibold">{check.label}</Text> },
      {
        key: 'status',
        content: (
          <Lozenge appearance={check.passed ? 'success' : check.severity === 'blocker' ? 'removed' : 'moved'}>
            {check.passed ? 'Pass' : check.severity === 'blocker' ? 'Blocker' : 'Needs Info'}
          </Lozenge>
        )
      },
      { key: 'finding', content: <Text>{check.message}</Text> }
    ]
  }));

  return (
    <Stack space="space.200">
      {/* Top Score Banner */}
      <Box xcss={summaryBarStyle}>
        <Stack space="space.100">
          <Inline spread="space-between" alignBlock="center">
            <Inline space="space.100" alignBlock="center">
              <Heading size="small">ApproveFlow Readiness</Heading>
              <Lozenge appearance={theme.appearance} isBold>
                {theme.label}
              </Lozenge>
              <Badge appearance={theme.badgeAppearance} max={100}>
                {analysis.score}
              </Badge>
            </Inline>
            <ButtonGroup label="Panel actions">
              <LoadingButton
                appearance="subtle"
                isLoading={refreshing}
                onClick={() => loadAnalysis(true)}
              >
                Re-analyze
              </LoadingButton>
              <LoadingButton
                appearance="primary"
                isLoading={postingComment}
                onClick={() => setCommentModalOpen(true)}
              >
                Post Review Comment
              </LoadingButton>
            </ButtonGroup>
          </Inline>

          <ProgressBar
            value={Math.max(0.02, (analysis.score || 0) / 100)}
            appearance={analysis.status === 'GREEN' ? 'success' : 'default'}
            ariaLabel={`Readiness score ${analysis.score} out of 100`}
          />

          <Text size="small">
            Score: {analysis.score}/100 | Approval Tier: {analysis.tier?.name || 'Pending'}
          </Text>
        </Stack>
      </Box>

      {feedback && (
        <SectionMessage appearance={feedback.appearance}>
          <Text>{feedback.text}</Text>
        </SectionMessage>
      )}

      {/* Next Step Guidance */}
      <SectionMessage appearance={theme.sectionAppearance} title="Recommended Next Step">
        <Text>{analysis.recommendedNextStep}</Text>
      </SectionMessage>

      {/* Extracted Request Snapshot */}
      <Box xcss={cardStyle}>
        <Stack space="space.100">
          <Heading size="xsmall">Extracted Request Snapshot</Heading>
          <TagGroup>
            <Tag text={`Vendor: ${details.vendorOrTool || 'Missing'}`} color={details.vendorOrTool ? 'blue' : 'red'} />
            <Tag text={`Annual Spend: ${formatUsd(details.annualizedSpend)}`} color={details.annualizedSpend ? 'green' : 'red'} />
            <Tag text={`Cadence: ${details.billingCadence || 'Unspecified'}`} color={details.billingCadence ? 'teal' : 'yellow'} />
            <Tag text={`Seats: ${details.seatCount || 'Not specified'}`} />
            <Tag text={`Owner: ${details.owner || 'Unassigned'}`} color={details.owner ? 'purple' : 'yellow'} />
          </TagGroup>
          {analysis.tier?.approvers?.length > 0 && (
            <Text size="small">
              Required Approvers: {analysis.tier.approvers.join(' -> ')}
            </Text>
          )}
        </Stack>
      </Box>

      {/* Tabbed Breakdown for Checklist, Duplicates, and Policy + Graph Context */}
      <Tabs id="approveflow-issue-tabs">
        <TabList>
          <Tab>Checklist ({(analysis.checks || []).length})</Tab>
          <Tab>Duplicates ({(analysis.duplicates || []).length})</Tab>
          <Tab>Policy & Graph</Tab>
        </TabList>

        <TabPanel>
          <Box paddingBlockStart="space.150">
            <DynamicTable
              head={checklistHead}
              rows={checklistRows}
              isFixedSize
              emptyView={<Text>No checklist checks available.</Text>}
            />
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.150">
            {analysis.duplicates && analysis.duplicates.length > 0 ? (
              <Stack space="space.100">
                <SectionMessage appearance="warning" title="Potential Duplicate or Overlapping Tools Detected">
                  <Text>
                    Review these existing Jira tickets before approving new licenses to avoid redundant SaaS spend.
                  </Text>
                </SectionMessage>
                {analysis.duplicates.map((dup) => (
                  <Box key={dup.issueKey} xcss={cardStyle}>
                    <Stack space="space.050">
                      <Inline spread="space-between" alignBlock="center">
                        <Inline space="space.100" alignBlock="center">
                          {dup.issueUrl ? (
                            <Link href={dup.issueUrl} openNewTab>
                              {dup.issueKey}
                            </Link>
                          ) : (
                            <Text weight="bold">{dup.issueKey}</Text>
                          )}
                          <Lozenge appearance="inprogress">{dup.statusName}</Lozenge>
                        </Inline>
                        <Text size="small">
                          {dup.annualizedSpend ? `${formatUsd(dup.annualizedSpend)}/yr` : 'Cost N/A'}
                        </Text>
                      </Inline>
                      <Text weight="semibold">{dup.summary}</Text>
                      <Text size="small">{dup.reason}</Text>
                    </Stack>
                  </Box>
                ))}
              </Stack>
            ) : (
              <SectionMessage appearance="success" title="No Duplicate Tool Requests Found">
                <Text>
                  ApproveFlow scanned open Jira requests and found no conflicting vendor or tool overlap.
                </Text>
              </SectionMessage>
            )}
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.150">
            <Stack space="space.150">
              <Box xcss={cardStyle}>
                <Stack space="space.075">
                  <Inline spread="space-between" alignBlock="center">
                    <Heading size="xsmall">Confluence Procurement Policy</Heading>
                    <Lozenge appearance={analysis.policySummary?.source === 'confluence' ? 'success' : 'neutral'}>
                      {analysis.policySummary?.source === 'confluence' ? 'Live Confluence Policy' : 'Default Policy Rules'}
                    </Lozenge>
                  </Inline>
                  <List type="unordered">
                    {(analysis.policySummary?.rulesSummary || []).map((rule, idx) => (
                      <ListItem key={`rule-${idx}`}>{rule}</ListItem>
                    ))}
                  </List>
                  {analysis.policySummary?.matchedPages?.length > 0 && (
                    <Stack space="space.050">
                      <Text weight="semibold" size="small">Matched Confluence Pages:</Text>
                      {analysis.policySummary.matchedPages.map((page) => (
                        <Inline key={page.id} space="space.100">
                          {page.fullUrl ? (
                            <Link href={page.fullUrl} openNewTab>
                              {page.title}
                            </Link>
                          ) : (
                            <Text>{page.title}</Text>
                          )}
                        </Inline>
                      ))}
                    </Stack>
                  )}
                </Stack>
              </Box>

              <Box xcss={cardStyle}>
                <Stack space="space.075">
                  <Inline spread="space-between" alignBlock="center">
                    <Heading size="xsmall">Teamwork Graph Context</Heading>
                    <Lozenge appearance={analysis.teamworkContext?.available ? 'success' : 'information'}>
                      {analysis.teamworkContext?.available ? 'Graph Verified' : 'Standard Context'}
                    </Lozenge>
                  </Inline>
                  <Text size="small">{analysis.teamworkContext?.note}</Text>
                  {analysis.teamworkContext?.insights?.length > 0 && (
                    <List type="unordered">
                      {analysis.teamworkContext.insights.map((insight, idx) => (
                        <ListItem key={`twg-${idx}`}>{insight}</ListItem>
                      ))}
                    </List>
                  )}
                </Stack>
              </Box>
            </Stack>
          </Box>
        </TabPanel>
      </Tabs>

      {/* Optional Reviewer Note Modal before Posting Comment */}
      <ModalTransition>
        {commentModalOpen && (
          <Modal onClose={() => setCommentModalOpen(false)}>
            <ModalHeader>
              <ModalTitle>Post Readiness Review Comment</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>
                  ApproveFlow will post a structured checklist comment to {analysis.issueKey} with the current score ({analysis.score}/100 - {analysis.status}), missing items, and duplicate alerts.
                </Text>
                <Stack space="space.050">
                  <Label labelFor="approveflow-reviewer-note">Optional Reviewer Note</Label>
                  <TextArea
                    id="approveflow-reviewer-note"
                    placeholder="e.g., Please attach the vendor SOC2 report and confirm if Design team already has Figma seats."
                    value={reviewerNote}
                    onChange={(e) => setReviewerNote(e.target.value)}
                  />
                </Stack>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setCommentModalOpen(false)}>
                Cancel
              </Button>
              <LoadingButton
                appearance="primary"
                isLoading={postingComment}
                onClick={() => handlePostComment(reviewerNote)}
              >
                Post Checklist Comment
              </LoadingButton>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <IssueReadinessPanel />
  </React.StrictMode>
);
