import type { ResolvedThread } from '../../domain/commercialKernel/deriveThreads';
import type { CommercialCommitment } from '../../domain/commercialKernel/types';
import type { SalesWorkspaceData } from '../../services/workspaceData';

export type ReviewSources = ReadonlyMap<string, string | null>;

/** Index labels from the same loaded scope as the recommendation. Null marks an ambiguous ID. */
export function indexCommercialReviewSources(
  workspace: Pick<SalesWorkspaceData, 'opportunities' | 'quotes' | 'evidence' | 'conditions' | 'requirements' | 'dependencies' | 'timing'>,
  threads: readonly Pick<ResolvedThread, 'id' | 'title' | 'isSample'>[],
  commitments: readonly Pick<CommercialCommitment, 'id' | 'commitmentText' | 'isSample'>[],
  sampleWorkspace: boolean,
): ReviewSources {
  const sources = new Map<string, string | null>();
  const add = (row: { id: string; isSample?: boolean; source?: string }, kind: string, label: string) => {
    if (Boolean(row.isSample || row.source === 'demo') !== sampleWorkspace) return;
    const { id } = row;
    sources.set(id, sources.has(id) ? null : (label.trim() ? `${kind} · ${label.trim()}` : kind));
  };
  for (const row of workspace.opportunities) add(row, 'Opportunity', row.opportunityName);
  for (const row of workspace.quotes) add(row, 'Quote', row.title || row.quoteId);
  for (const row of threads) add(row, 'Commercial thread', row.title);
  for (const row of commitments) add(row, 'Commitment', row.commitmentText);
  for (const row of workspace.evidence) add(row, 'Recorded evidence', row.summary);
  for (const row of workspace.conditions) add(row, 'Condition', row.statement);
  for (const row of workspace.requirements) add(row, 'Requirement', row.expectedOutcome);
  for (const row of workspace.dependencies) add(row, 'Dependency', row.basis);
  for (const row of workspace.timing) add(row, 'Timing assertion', row.basis);
  return sources;
}

type EvidenceCitation = {
  id: string;
} & ({ status: 'available'; label: string } | { status: 'unavailable' | 'conflicting' });

export function resolveCommercialReviewSources(ids: readonly string[], sources?: ReviewSources) {
  return [...new Set(ids)].map((id): EvidenceCitation => {
    const label = sources?.get(id);
    if (label === undefined) return { id, status: 'unavailable' };
    if (label === null) return { id, status: 'conflicting' };
    return { id, status: 'available', label };
  });
}

/** Compare only this draft's referenced business records. The basis stays in memory. */
export function commercialReviewEvidenceBasis(
  ids: readonly string[],
  workspace: Pick<SalesWorkspaceData, 'opportunities' | 'quotes' | 'evidence' | 'conditions' | 'requirements' | 'dependencies' | 'timing' | 'threads'> | null,
  commitments: readonly Pick<CommercialCommitment, 'id' | 'isSample' | 'commitmentText' | 'currentDueDate' | 'opportunityId' | 'status' | 'ownerLabel'>[],
  labels: ReviewSources | undefined,
  sampleWorkspace: boolean,
): string | undefined {
  if (!workspace || !labels || ids.some(id => typeof labels.get(id) !== 'string')) return;
  // Use persisted records. Derived threads may synthesize timestamps on every read.
  const citedThreads = workspace.threads.map(({ id, isSample, accountId, accountName, opportunityId, title,
    objective, status, currentMoneyState, currentWaitingParty, lastActivityAt, archivedAt }) => ({
    id, isSample, accountId, accountName, opportunityId, title, objective, status, currentMoneyState,
    currentWaitingParty, lastActivityAt, archivedAt,
  }));
  const rows = [...citedThreads, ...workspace.opportunities, ...workspace.quotes, ...workspace.evidence,
    ...workspace.conditions, ...workspace.requirements, ...workspace.dependencies, ...workspace.timing,
    ...commitments.map(({ id, isSample, commitmentText, currentDueDate, opportunityId, status, ownerLabel }) =>
      ({ id, isSample, commitmentText, currentDueDate, opportunityId, status, ownerLabel }))];
  const selected = new Map(rows.filter(row => Boolean(row.isSample || ('source' in row && row.source === 'demo')) === sampleWorkspace)
    .map(row => [row.id, row]));
  return JSON.stringify([...ids].sort().map(id => [id, labels.get(id), selected.get(id)]), (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : value);
}
