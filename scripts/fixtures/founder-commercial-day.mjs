/** Serialized by Playwright into a throwaway browser. No account or cloud credentials. */
export function seedFounderCommercialDay({ origin, partial = false }) {
  if (location.origin !== origin || sessionStorage.getItem('founder-day-fixture')) return;
  sessionStorage.setItem('founder-day-fixture', 'true');
  localStorage.setItem('memoire_demo_workspace', 'interactive-demo');
  localStorage.setItem('memoire_reporting_currency', 'USD');
  const day = offset => {
    const now = new Date();
    now.setUTCDate(now.getUTCDate() + offset);
    return now.toISOString().slice(0, 10);
  };
  const at = day(-3) + 'T09:00:00.000Z';
  const scanner = '10000000-0000-4000-8000-000000000001';
  const microscope = '10000000-0000-4000-8000-000000000002';
  const service = '10000000-0000-4000-8000-000000000003';
  const renewal = '10000000-0000-4000-8000-000000000004';
  const university = { id: '10000000-0000-4000-8000-000000000005', accountName: 'Fictional Redwood University' };
  const institute = { id: '10000000-0000-4000-8000-000000000006', accountName: 'Fictional Harbor Institute' };
  const brand = 'Fictional Heliotrope Imaging';
  const time = { createdAt: at, updatedAt: at };
  const kernel = { ...time, userId: null, sourceType: 'manual' };
  const write = (name, rows) => localStorage.setItem(`memoire.${name}.v1`, JSON.stringify(rows));
  const deal = (id, account, opportunityName, patch = {}) => ({ ...time, id, accountId: account.id, accountName: account.accountName,
    opportunityName, currency: 'USD', status: 'Active', stage: 'Proposal', storageMode: 'local', estimatedValue: 1000, ...patch });
  write('accounts', [university, institute].map(account => ({ ...time, ...account })));
  write('opportunities', [deal(scanner, university, 'Slide scanner qualification', { brand, nextActionDate: day(1) }),
    deal(microscope, university, 'Microscope renewal', { brand }), deal(service, institute, 'Autumn servicing', { status: 'Won', stage: 'Won' }),
    deal(renewal, institute, 'Next-year maintenance', { stage: 'Negotiation' })]);
  const q = (id, opportunityId, account, opportunityName, patch) => ({ ...time, id, quoteId: id, opportunityId,
    accountName: account.accountName, opportunityName, title: `Quote ${id}`, amount: 1000, currency: 'USD', quoteDate: day(-30),
    validUntil: day(2), paymentTerm: 'Net 30', status: 'Sent', poStatus: 'Pending', deliveryStatus: 'Not scheduled', paymentStatus: 'Pending', ...patch });
  write('quotes', [q('SCANNER-01', scanner, university, 'Slide scanner qualification', {}),
    q('SERVICE-01', service, institute, 'Autumn servicing', { status: 'Accepted', poStatus: 'Received', deliveryStatus: 'Delivered', paymentStatus: 'Due', paymentDueDate: day(-10) }),
    q('RENEWAL-01', renewal, institute, 'Next-year maintenance', { status: 'Accepted' })]);
  write('orderReceivables', [{ ...time, id: `or-${service}`, opportunityId: service, installments: [], invoicedOn: day(-40),
    receipts: [{ id: 'practice-transfer', amount: 400, receivedOn: day(-20), currency: 'USD', method: 'Transfer', note: '' }] }]);
  write('supplierCommitments', [{ ...time, id: 'supplier-scanner', brand, party: 'supplier', kind: 'Document',
    linkedOpportunityId: scanner, label: 'Provide written LIMS compatibility', dueDate: day(1), status: 'open' },
    { ...time, id: 'supplier-brand', brand, party: 'supplier', kind: 'Document', label: 'Provide revised calibration terms', dueDate: day(-1), status: 'open' }]);
  write('planItems', [{ ...time, id: 'practice-plan', label: 'Confirm installation access with Harbor Institute', date: day(0),
    linkedOpportunityId: service, tag: institute.accountName, done: false, source: 'user' }]);
  const technical = { ...kernel, id: 'technical-requirement', accountId: university.id, opportunityId: scanner, expectedOutcome: 'Verify LIMS compatibility',
    question: 'Does the verified LIMS configuration work with the scanner?', role: 'required_later', lifecycle: 'active', conditionId: 'lims-condition' };
  write('outcomeRequirements', [technical, { ...technical, id: 'customer-requirement', expectedOutcome: 'Confirm lab approval',
    question: 'Will the lab approve the verified LIMS configuration?', role: 'required_now', conditionId: null }]);
  write('commercialDependencies', [{ ...kernel, id: 'scanner-dependency', opportunityId: scanner, dependentRequirementId: 'customer-requirement',
    prerequisiteRequirementId: 'technical-requirement', lifecycle: 'active', basis: 'The lab needs verified compatibility before approval.' }]);
  const observation = { ...kernel, id: 'lims-check', accountId: university.id, accountName: university.accountName, opportunityId: scanner,
    category: 'technical_outcome', providedBy: 'self', direction: 'neutral', summary: 'Seller checked supplier LIMS settings',
    evidenceText: 'Seller checked the supplier document against the lab’s required LIMS configuration.', observedAt: day(-2), recordedAt: at };
  write('commercialEvidence', [observation, { ...observation, id: 'calibration-conflict', opportunityId: microscope,
    summary: 'Calibration is billed separately', evidenceText: 'Supplier confirmed the revised service excludes calibration.' }]);
  write('commercialConditions', [{ ...kernel, id: 'lims-condition', accountId: university.id, opportunityId: scanner,
    statement: 'The scanner supports the lab’s LIMS configuration', conditionCategory: 'technical', intent: 'hypothesis', lifecycle: 'active',
    evidenceLinks: partial ? [] : [{ evidenceId: 'lims-check', assessment: 'supports', recordedAt: at }] },
    { ...kernel, id: 'calibration-condition', accountId: university.id, opportunityId: microscope, statement: 'Calibration is included',
      conditionCategory: 'technical', intent: 'hypothesis', lifecycle: 'active', evidenceLinks: [{ evidenceId: 'calibration-conflict', assessment: 'contradicts', recordedAt: at }] }]);
  write('salesActivities', [{ ...time, id: 'practice-request', activityType: 'Call', accountName: university.accountName,
    linkedOpportunityId: scanner, linkedOpportunityName: 'Slide scanner qualification',
    linkStatus: 'Linked', linkedAccountName: university.accountName, summary: 'Lab requested a slide scanner quotation and LIMS details.',
    rawNote: 'Lab requested a slide scanner quotation and LIMS details.', activityDate: day(-2), tags: [] }]);
}

export function founderSupplierStatement() {
  const at = new Date().toISOString();
  return { format: 'memoire.shared-commitment', version: 1, statementId: '7b0dca00-54ea-40ca-87dc-be91d1079ae8',
    issuedAt: at, sourceUpdatedAt: at, issuer: { reference: 'heliotrope', label: 'Fictional Heliotrope Imaging' },
    recipient: { reference: 'founder-rehearsal', label: 'Fictional seller' }, commitmentRef: 'supplier-scanner',
    promise: { responsiblePerson: 'Supplier specialist', text: 'Preview received. Written LIMS confirmation is still missing.',
      dueDate: null, status: 'open', completionEvidence: null }, sample: false,
    authority: { kind: 'issuer-declaration', recipientAccepted: false } };
}
