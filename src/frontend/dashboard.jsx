import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Badge,
  BarChart,
  Box,
  Button,
  DonutChart,
  DynamicTable,
  EmptyState,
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
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  TagGroup,
  Text,
  Textfield,
  xcss
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { formatUsd, getStatusTheme } from './utils';

const pageContainerStyle = xcss({
  padding: 'space.300'
});

const kpiCardStyle = xcss({
  backgroundColor: 'color.background.neutral.subtle',
  padding: 'space.200',
  borderRadius: 'border.radius.100',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border'
});

const sectionCardStyle = xcss({
  backgroundColor: 'color.background.neutral.subtle',
  padding: 'space.200',
  borderRadius: 'border.radius.100',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border'
});

/**
 * ApproveFlow Operations Dashboard (`jira:globalPage`).
 * Gives Finance, Procurement, Legal, and Ops teams a unified command center across
 * all software, vendor, and budget requests in Jira and Confluence.
 */
const OperationsDashboard = () => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [projectFilter, setProjectFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [postingForKey, setPostingForKey] = useState('');
  const [actionBanner, setActionBanner] = useState(null);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async (isRefresh = false, proj = projectFilter) => {
    try {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');
      const result = await invoke('getDashboardData', {
        projectKey: proj,
        statusFilter: 'ALL'
      });
      setData(result);
    } catch (err) {
      setError(err?.message || 'Failed to load ApproveFlow Operations Dashboard.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [projectFilter]);

  useEffect(() => {
    loadDashboard(false, '');
  }, [loadDashboard]);

  const handleQuickPostChecklist = async (issueKey) => {
    try {
      setPostingForKey(issueKey);
      setActionBanner(null);
      const res = await invoke('postChecklistComment', { issueKey });
      setActionBanner({
        appearance: 'success',
        text: `Posted readiness review checklist to ${res.issueKey} (${res.status}, ${res.score}/100).`
      });
    } catch (err) {
      setActionBanner({
        appearance: 'error',
        text: `Could not post checklist to ${issueKey}: ${err?.message || 'Unknown error'}`
      });
    } finally {
      setPostingForKey('');
    }
  };

  const filteredRequests = useMemo(() => {
    const list = data?.requests || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((req) => {
      if (statusFilter !== 'ALL' && req.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const hay = `${req.issueKey} ${req.summary} ${req.details?.vendorOrTool || ''} ${req.details?.owner || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [data, statusFilter, searchQuery]);

  const blockedRequests = useMemo(
    () => (data?.requests || []).filter((r) => r.status === 'RED' || r.status === 'YELLOW'),
    [data]
  );

  if (loading) {
    return (
      <Box xcss={pageContainerStyle}>
        <Inline space="space.150" alignBlock="center">
          <Spinner size="large" />
          <Text>Scanning Jira procurement tickets and Confluence approval policies...</Text>
        </Inline>
      </Box>
    );
  }

  if (error) {
    return (
      <Box xcss={pageContainerStyle}>
        <Stack space="space.200">
          <SectionMessage appearance="error" title="Dashboard Load Error">
            <Text>{error}</Text>
          </SectionMessage>
          <Button appearance="primary" onClick={() => loadDashboard(true, projectFilter)}>
            Retry
          </Button>
        </Stack>
      </Box>
    );
  }

  const kpis = data?.kpis || {};
  const projectOptions = [
    { label: 'All Jira Projects', value: '' },
    ...(data?.projects || []).map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }))
  ];
  const statusOptions = [
    { label: 'All Readiness Tiers', value: 'ALL' },
    { label: 'RED - Blocked', value: 'RED' },
    { label: 'YELLOW - Needs Info', value: 'YELLOW' },
    { label: 'GREEN - Ready', value: 'GREEN' }
  ];

  const requestTableHead = {
    cells: [
      { key: 'issue', content: 'Request', isSortable: true },
      { key: 'readiness', content: 'Readiness', isSortable: true },
      { key: 'vendor', content: 'Vendor / Tool', isSortable: true },
      { key: 'spend', content: 'Est. Annual Spend', isSortable: true },
      { key: 'gaps', content: 'Gaps / Alerts' },
      { key: 'actions', content: 'Actions' }
    ]
  };

  const buildRows = (items) =>
    items.map((item) => {
      const theme = getStatusTheme(item.status);
      return {
        key: item.issueKey,
        cells: [
          {
            key: 'issue',
            content: (
              <Stack space="space.050">
                {item.issueUrl ? (
                  <Link href={item.issueUrl} openNewTab>
                    {item.issueKey}
                  </Link>
                ) : (
                  <Text weight="bold">{item.issueKey}</Text>
                )}
                <Text size="small">{item.summary}</Text>
              </Stack>
            )
          },
          {
            key: 'readiness',
            content: (
              <Inline space="space.075" alignBlock="center">
                <Lozenge appearance={theme.appearance} isBold>
                  {theme.label}
                </Lozenge>
                <Badge appearance={theme.badgeAppearance} max={100}>
                  {item.score}
                </Badge>
              </Inline>
            )
          },
          {
            key: 'vendor',
            content: (
              <Stack space="space.025">
                <Text weight="semibold">{item.details?.vendorOrTool || 'Unspecified'}</Text>
                <Text size="small">{item.details?.category || ''}</Text>
              </Stack>
            )
          },
          {
            key: 'spend',
            content: <Text>{formatUsd(item.details?.annualizedSpend)}</Text>
          },
          {
            key: 'gaps',
            content: (
              <Stack space="space.025">
                <Text size="small">
                  {item.missingItems?.length > 0
                    ? `${item.missingItems.length} item(s) to clarify`
                    : 'All required details present'}
                </Text>
                {item.duplicates?.length > 0 && (
                  <Lozenge appearance="moved">
                    {item.duplicates.length} duplicate alert(s)
                  </Lozenge>
                )}
              </Stack>
            )
          },
          {
            key: 'actions',
            content: (
              <Inline space="space.100">
                <Button appearance="subtle" onClick={() => setSelectedRequest(item)}>
                  Inspect
                </Button>
                <LoadingButton
                  appearance="default"
                  isLoading={postingForKey === item.issueKey}
                  onClick={() => handleQuickPostChecklist(item.issueKey)}
                >
                  Post Checklist
                </LoadingButton>
              </Inline>
            )
          }
        ]
      };
    });

  return (
    <Box xcss={pageContainerStyle}>
      <Stack space="space.300">
        {/* Header & Filter Controls */}
        <Inline spread="space-between" alignBlock="center">
          <Stack space="space.050">
            <Heading size="large">ApproveFlow Operations Center</Heading>
            <Text>
              Smart software, vendor, and budget readiness across Jira requests and Confluence approval policies.
            </Text>
          </Stack>
          <LoadingButton
            appearance="primary"
            isLoading={refreshing}
            onClick={() => loadDashboard(true, projectFilter)}
          >
            Refresh Requests
          </LoadingButton>
        </Inline>

        {actionBanner && (
          <SectionMessage appearance={actionBanner.appearance}>
            <Text>{actionBanner.text}</Text>
          </SectionMessage>
        )}

        {/* Executive KPI Cards */}
        <Inline space="space.200" grow="fill">
          <Box xcss={kpiCardStyle}>
            <Stack space="space.050">
              <Text size="small">Open Requests Evaluated</Text>
              <Heading size="large">{kpis.totalRequests || 0}</Heading>
              <Text size="small">Avg Score: {kpis.averageScore || 0}/100</Text>
            </Stack>
          </Box>
          <Box xcss={kpiCardStyle}>
            <Stack space="space.050">
              <Text size="small">Blocked / Needs Clarification</Text>
              <Heading size="large">{(kpis.redCount || 0) + (kpis.yellowCount || 0)}</Heading>
              <Text size="small">
                {kpis.redCount || 0} Red | {kpis.yellowCount || 0} Yellow | {kpis.greenCount || 0} Green
              </Text>
            </Stack>
          </Box>
          <Box xcss={kpiCardStyle}>
            <Stack space="space.050">
              <Text size="small">Requested Annual Spend</Text>
              <Heading size="large">{formatUsd(kpis.totalAnnualSpend || 0)}</Heading>
              <Text size="small">Annualized SaaS & vendor pipeline</Text>
            </Stack>
          </Box>
          <Box xcss={kpiCardStyle}>
            <Stack space="space.050">
              <Text size="small">Potential Duplicate Savings</Text>
              <Heading size="large">{formatUsd(kpis.potentialDuplicateAnnualSpend || 0)}</Heading>
              <Text size="small">{kpis.duplicateClusterCount || 0} overlapping vendor cluster(s)</Text>
            </Stack>
          </Box>
        </Inline>

        {/* Visual Analytics Row */}
        {(data?.charts?.readinessChartData?.length > 0 ||
          data?.charts?.spendByVendorChartData?.length > 0) && (
          <Inline space="space.200" grow="fill">
            {data?.charts?.readinessChartData?.length > 0 && (
              <Box xcss={sectionCardStyle}>
                <DonutChart
                  title="Request Readiness Breakdown"
                  subtitle="Green vs Yellow vs Red requests"
                  data={data.charts.readinessChartData}
                  colorAccessor="status"
                  labelAccessor="status"
                  valueAccessor="count"
                  height={280}
                  showMarkLabels
                />
              </Box>
            )}
            {data?.charts?.spendByVendorChartData?.length > 0 && (
              <Box xcss={sectionCardStyle}>
                <BarChart
                  title="Top Requested Tools by Annualized Spend ($)"
                  subtitle="Helps Finance spot high-impact renewals & consolidation targets"
                  data={data.charts.spendByVendorChartData}
                  xAccessor="vendor"
                  yAccessor="annualSpend"
                  colorAccessor="vendor"
                  height={280}
                />
              </Box>
            )}
          </Inline>
        )}

        {/* Filter Bar */}
        <Inline space="space.200" alignBlock="end">
          <Box>
            <Stack space="space.050">
              <Label labelFor="approveflow-search">Search requests, vendors, or owners</Label>
              <Textfield
                id="approveflow-search"
                placeholder="e.g. Figma, Cursor, PROC-12..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </Stack>
          </Box>
          <Box>
            <Stack space="space.050">
              <Label labelFor="approveflow-project-filter">Filter by Project</Label>
              <Select
                inputId="approveflow-project-filter"
                options={projectOptions}
                value={projectOptions.find((o) => o.value === projectFilter)}
                onChange={(option) => {
                  const nextProj = option?.value || '';
                  setProjectFilter(nextProj);
                  loadDashboard(true, nextProj);
                }}
              />
            </Stack>
          </Box>
          <Box>
            <Stack space="space.050">
              <Label labelFor="approveflow-status-filter">Filter by Readiness</Label>
              <Select
                inputId="approveflow-status-filter"
                options={statusOptions}
                value={statusOptions.find((o) => o.value === statusFilter)}
                onChange={(option) => setStatusFilter(option?.value || 'ALL')}
              />
            </Stack>
          </Box>
        </Inline>

        {/* Main Operations Tabs */}
        <Tabs id="approveflow-dashboard-tabs">
          <TabList>
            <Tab>All Requests ({filteredRequests.length})</Tab>
            <Tab>Duplicate Tool Alerts ({(data?.duplicateAlerts || []).length})</Tab>
            <Tab>Blocked & Needs Info ({blockedRequests.length})</Tab>
            <Tab>Policy Rules</Tab>
          </TabList>

          <TabPanel>
            <Box paddingBlockStart="space.200">
              <DynamicTable
                head={requestTableHead}
                rows={buildRows(filteredRequests)}
                rowsPerPage={10}
                emptyView={
                  <EmptyState
                    header="No matching procurement requests"
                    description="Create a Jira issue like 'Buy 10 seats of Figma at $150/mo' or clear your active filters."
                  />
                }
              />
            </Box>
          </TabPanel>

          <TabPanel>
            <Box paddingBlockStart="space.200">
              {data?.duplicateAlerts?.length > 0 ? (
                <Stack space="space.150">
                  {data.duplicateAlerts.map((cluster) => (
                    <Box key={cluster.vendor} xcss={sectionCardStyle}>
                      <Stack space="space.100">
                        <Inline spread="space-between" alignBlock="center">
                          <Inline space="space.100" alignBlock="center">
                            <Heading size="small">{cluster.vendor}</Heading>
                            <Lozenge appearance="moved">
                              {cluster.requests.length} overlapping requests
                            </Lozenge>
                          </Inline>
                          <Text weight="semibold">
                            Potential Consolidation Savings: {formatUsd(cluster.redundantSpend)}/yr
                          </Text>
                        </Inline>
                        <List type="unordered">
                          {cluster.requests.map((r) => (
                            <ListItem key={r.issueKey}>
                              {r.issueKey}: {r.summary} ({r.statusName}, {formatUsd(r.annualizedSpend)}/yr, Owner: {r.owner})
                            </ListItem>
                          ))}
                        </List>
                      </Stack>
                    </Box>
                  ))}
                </Stack>
              ) : (
                <SectionMessage appearance="success" title="No Duplicate Tool Clusters Detected">
                  <Text>No overlapping software or vendor requests were detected across open Jira tickets.</Text>
                </SectionMessage>
              )}
            </Box>
          </TabPanel>

          <TabPanel>
            <Box paddingBlockStart="space.200">
              <DynamicTable
                head={requestTableHead}
                rows={buildRows(blockedRequests)}
                rowsPerPage={10}
                emptyView={
                  <SectionMessage appearance="success" title="Zero Blocked Approvals">
                    <Text>All evaluated requests currently meet Green readiness criteria.</Text>
                  </SectionMessage>
                }
              />
            </Box>
          </TabPanel>

          <TabPanel>
            <Box paddingBlockStart="space.200">
              <Box xcss={sectionCardStyle}>
                <Stack space="space.150">
                  <Inline spread="space-between" alignBlock="center">
                    <Heading size="small">Active Procurement & Approval Policy</Heading>
                    <Lozenge appearance={data?.policySummary?.source === 'confluence' ? 'success' : 'neutral'}>
                      {data?.policySummary?.source === 'confluence' ? 'Sourced from Confluence' : 'Built-in Default Policy'}
                    </Lozenge>
                  </Inline>
                  {data?.policySummary?.diagnostic && (
                    <SectionMessage appearance="information">
                      <Text>{data.policySummary.diagnostic}</Text>
                    </SectionMessage>
                  )}
                  <List type="unordered">
                    {(data?.policySummary?.rulesSummary || []).map((rule, idx) => (
                      <ListItem key={`policy-rule-${idx}`}>{rule}</ListItem>
                    ))}
                  </List>
                  {data?.policySummary?.matchedPages?.length > 0 && (
                    <Stack space="space.075">
                      <Heading size="xsmall">Confluence Pages Matched</Heading>
                      {data.policySummary.matchedPages.map((page) => (
                        <Box key={page.id} xcss={kpiCardStyle}>
                          <Stack space="space.050">
                            {page.fullUrl ? (
                              <Link href={page.fullUrl} openNewTab>
                                {page.title}
                              </Link>
                            ) : (
                              <Text weight="semibold">{page.title}</Text>
                            )}
                            <Text size="small">{page.excerpt}</Text>
                          </Stack>
                        </Box>
                      ))}
                    </Stack>
                  )}
                </Stack>
              </Box>
            </Box>
          </TabPanel>
        </Tabs>

        {/* Inspect Modal */}
        <ModalTransition>
          {selectedRequest && (
            <Modal onClose={() => setSelectedRequest(null)} width="large">
              <ModalHeader>
                <ModalTitle>
                  {selectedRequest.issueKey}: {selectedRequest.summary}
                </ModalTitle>
              </ModalHeader>
              <ModalBody>
                <Stack space="space.150">
                  <Inline space="space.100" alignBlock="center">
                    <Lozenge appearance={getStatusTheme(selectedRequest.status).appearance} isBold>
                      {getStatusTheme(selectedRequest.status).label}
                    </Lozenge>
                    <Text weight="semibold">Score: {selectedRequest.score}/100</Text>
                    <Text>Tier: {selectedRequest.tier?.name}</Text>
                  </Inline>
                  <TagGroup>
                    <Tag text={`Vendor: ${selectedRequest.details?.vendorOrTool || 'Missing'}`} />
                    <Tag text={`Annual Spend: ${formatUsd(selectedRequest.details?.annualizedSpend)}`} />
                    <Tag text={`Owner: ${selectedRequest.details?.owner || 'Unassigned'}`} />
                  </TagGroup>
                  <SectionMessage appearance={getStatusTheme(selectedRequest.status).sectionAppearance}>
                    <Text>{selectedRequest.recommendedNextStep}</Text>
                  </SectionMessage>
                  <Heading size="xsmall">Readiness Checks</Heading>
                  <List type="unordered">
                    {(selectedRequest.checks || []).map((c) => (
                      <ListItem key={c.id}>
                        {c.passed ? '[PASS]' : '[GAP]'} {c.label}: {c.message}
                      </ListItem>
                    ))}
                  </List>
                </Stack>
              </ModalBody>
              <ModalFooter>
                <Button appearance="subtle" onClick={() => setSelectedRequest(null)}>
                  Close
                </Button>
                <LoadingButton
                  appearance="primary"
                  isLoading={postingForKey === selectedRequest.issueKey}
                  onClick={() => handleQuickPostChecklist(selectedRequest.issueKey)}
                >
                  Post Checklist Comment
                </LoadingButton>
              </ModalFooter>
            </Modal>
          )}
        </ModalTransition>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <OperationsDashboard />
  </React.StrictMode>
);
