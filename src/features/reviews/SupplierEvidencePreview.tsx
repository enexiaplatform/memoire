import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuthContext } from '../../auth/authContext';
import type { SharedCommitmentStatement } from '../../domain/commercialKernel/sharedCommitment';
import { supplierEvidenceContext } from '../../domain/commercialKernel/supplierEvidenceContext';
import type { CommercialScope } from '../../domain/commercialKernel/types';
import { supabaseClient } from '../../lib/supabaseClient';
import { loadCloudJsonCollection } from '../../services/cloudJsonCollectionStore';
import { captureLocalWorkspaceScope } from '../../services/localWorkspaceOwner';
import { loadSupplierCommitments, sanitizeSupplierCommitment } from '../../services/supplierCommitmentStore';
import type { SalesWorkspaceData } from '../../services/workspaceData';
import type { SupplierCommitmentRecord } from '../../utils/supplierCommitments';

const descriptions = {
  exact: 'The supplied reference matches an open supplier promise linked to this opportunity. Verify the claim before using it.',
  possible: 'The supplier label matches workspace records. Confirm which deal and requirement the claim belongs to.',
  ambiguous: 'More than one record could match. Choose where to inspect the claim before linking anything.',
  none: 'No eligible supplier promise or opportunity matched the supplied reference and supplier label.',
};

export function SupplierEvidencePreview({ scope, statement, workspace, workspaceUnavailable }: {
  scope: CommercialScope;
  statement: SharedCommitmentStatement;
  workspace: Pick<SalesWorkspaceData, 'opportunities' | 'requirements' | 'conditions'> | null;
  workspaceUnavailable: boolean;
}) {
  const { session } = useAuthContext();
  const token = session?.access_token;
  const [read, setRead] = useState<{ owner: CommercialScope['userId']; token: string | undefined; rows: SupplierCommitmentRecord[] | null }>();
  useEffect(() => {
    const current = captureLocalWorkspaceScope(scope.userId);
    if (!current() || (scope.userId && !token)) return;
    const controller = new AbortController();
    const readPromises = async () => {
      if (!scope.userId) return loadSupplierCommitments();
      const identity = await supabaseClient?.auth.getUser(token);
      if (!identity?.data.user || identity.error || identity.data.user.id !== session?.user.id
        || controller.signal.aborted || !current()) return null;
      const rows = await loadCloudJsonCollection<SupplierCommitmentRecord>('supplier_commitments', scope.userId, controller.signal);
      return rows.map(sanitizeSupplierCommitment).filter((row): row is SupplierCommitmentRecord => row !== null);
    };
    void readPromises().then(rows => {
      if (!controller.signal.aborted && current()) setRead({ owner: scope.userId, token, rows });
    }).catch(() => {
      if (!controller.signal.aborted && current()) setRead({ owner: scope.userId, token, rows: null });
    });
    return () => controller.abort();
  }, [scope.userId, scope.sampleDataActive, session?.user.id, token]);

  if (scope.userId && !token) return null;
  if (!workspace && workspaceUnavailable) return <p role="status">Supplier context is unavailable.</p>;
  if (!workspace || read?.owner !== scope.userId || read.token !== token) return <p role="status">Checking supplier context…</p>;
  if (!read.rows) return <p role="status">Supplier context is unavailable.</p>;
  const result = supplierEvidenceContext({ scope, statement, promises: read.rows,
    opportunities: workspace.opportunities, requirements: workspace.requirements, conditions: workspace.conditions });

  return <section aria-label="Suggested supplier context" className="mt-3 space-y-2 rounded-lg border border-line p-3 text-sm">
    <h4 className="font-semibold">Suggested supplier context</h4>
    <p>{descriptions[result.kind]}</p>
    <p className="text-muted">{statement.promise.completionEvidence
      ? 'Completion evidence was supplied. Check what it supports and what remains outstanding.'
      : 'The statement includes no completion evidence. Keep the supplier promise open until you verify the requirement.'}</p>
    {result.promises.slice(0, 5).map(promise => <p className="break-words" key={promise.id}>
      {promise.label}{promise.dueDate ? ` · Due ${promise.dueDate}` : ''}
    </p>)}
    {result.deals.length > 0 && <ul className="space-y-2">
      {result.deals.slice(0, 5).map(deal => <li className="break-words" key={deal.id}>
        <Link className="inline-flex min-h-11 items-center font-semibold text-brand-blue underline"
          to={`/app/opportunities?opportunityId=${encodeURIComponent(deal.id)}&reviewEvidence=1`}>Review evidence for {deal.name}</Link>
        <p>{deal.account}</p>
        {deal.requirements.length > 0 && <p className="text-muted">Recorded requirements: {deal.requirements.slice(0, 3).join(' · ')}</p>}
        {deal.conditions.length > 0 && <p className="text-muted">Linked technical conditions: {deal.conditions.slice(0, 3).join(' · ')}</p>}
      </li>)}
    </ul>}
    {result.deals.length > 5 && <p>Showing five of {result.deals.length} possible opportunities.</p>}
  </section>;
}
