/**
 * Shared presentation helpers for ApproveFlow UI Kit components.
 */

/**
 * Maps Green/Yellow/Red readiness status to UI Kit Lozenge appearance and label.
 *
 * @param {'GREEN'|'YELLOW'|'RED'} status
 * @returns {{ appearance: string, label: string, sectionAppearance: string, badgeAppearance: string }}
 */
export function getStatusTheme(status) {
  if (status === 'GREEN') {
    return {
      appearance: 'success',
      label: 'GREEN - Ready',
      sectionAppearance: 'success',
      badgeAppearance: 'added'
    };
  }
  if (status === 'YELLOW') {
    return {
      appearance: 'moved',
      label: 'YELLOW - Needs Info',
      sectionAppearance: 'warning',
      badgeAppearance: 'primary'
    };
  }
  return {
    appearance: 'removed',
    label: 'RED - Blocked',
    sectionAppearance: 'error',
    badgeAppearance: 'important'
  };
}

/**
 * Formats a USD amount cleanly for UI cards and tables.
 *
 * @param {number|null|undefined} amount
 * @returns {string}
 */
export function formatUsd(amount) {
  if (typeof amount !== 'number' || Number.isNaN(amount)) {
    return 'Not specified';
  }
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}
