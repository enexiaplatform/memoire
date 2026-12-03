import type { CrmLiteOpportunity } from '../../services/opportunityStore';
import { normalizeEntityName } from '../../utils/accountIdentity.ts';
import { isLeadStage } from '../../utils/leadIdentity.ts';
import type { SupplierCommitmentRecord } from '../../utils/supplierCommitments';
import type { CommercialCondition } from './commercialCondition';
import type { OutcomeRequirement } from './outcomeRequirement';
import type { SharedCommitmentStatement } from './sharedCommitment';
import type { CommercialScope } from './types';

export function supplierEvidenceContext({ scope, statement, opportunities, promises, requirements, conditions = [] }: {
  scope: CommercialScope;
  statement: SharedCommitmentStatement;
  opportunities: readonly CrmLiteOpportunity[];
  promises: readonly SupplierCommitmentRecord[];
  requirements: readonly OutcomeRequirement[];
  conditions?: readonly CommercialCondition[];
}) {
  const sample = Boolean(scope.sampleDataActive);
  if (statement.sample !== sample) return { kind: 'none' as const, deals: [], promises: [] };
  const supplier = normalizeEntityName(statement.issuer.label);
  const sameMode = (row: { isSample?: boolean; source?: string }) => Boolean(row.isSample || row.source === 'demo') === sample;
  const eligible = opportunities.filter(row => sameMode(row) && (row.userId ?? null) === scope.userId
    && row.accountId && row.status === 'Active' && !isLeadStage(row.stage));
  const brandPromises = promises.filter(row => sameMode(row) && !row.__deleted && row.status === 'open'
    && row.party === 'supplier' && supplier && normalizeEntityName(row.brand) === supplier);
  const exact = brandPromises.filter(row => row.id === statement.commitmentRef);
  const linked = exact.length === 1 && exact[0].linkedOpportunityId
    ? eligible.filter(row => row.id === exact[0].linkedOpportunityId) : [];
  const promiseDeals = new Set(brandPromises.map(promise => promise.linkedOpportunityId));
  const possible = linked.length ? linked : eligible.filter(row => supplier && (
    normalizeEntityName(row.brand || '') === supplier || promiseDeals.has(row.id)
  ));
  const candidates = possible.slice().sort((a, b) => a.opportunityName.localeCompare(b.opportunityName) || a.id.localeCompare(b.id));
  const kind: 'ambiguous' | 'exact' | 'possible' | 'none' = candidates.length > 1 || exact.length > 1 ? 'ambiguous' : linked.length === 1 ? 'exact'
    : candidates.length || brandPromises.length ? 'possible' : 'none';
  return {
    kind,
    deals: candidates.map(row => {
      const related = requirements.filter(requirement => sameMode(requirement) && requirement.userId === scope.userId
        && requirement.accountId === row.accountId && requirement.opportunityId === row.id
        && requirement.lifecycle === 'active' && requirement.role !== 'context');
      const linkedConditions = new Set(related.map(requirement => requirement.conditionId));
      return { id: row.id, name: row.opportunityName, account: row.accountName,
        requirements: related.map(requirement => requirement.expectedOutcome),
        conditions: conditions.filter(condition => linkedConditions.has(condition.id) && sameMode(condition)
          && condition.userId === scope.userId && condition.accountId === row.accountId && condition.opportunityId === row.id
          && condition.lifecycle === 'active' && condition.conditionCategory === 'technical').map(condition => condition.statement) };
    }),
    promises: (kind === 'exact' ? exact : brandPromises).slice().sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id)),
  };
}
