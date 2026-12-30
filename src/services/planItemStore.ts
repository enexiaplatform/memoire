import { getWorkspaceBrowserStorage } from './workspaceBrowserStorage.ts';
import { guardLocalWorkspaceScope, WorkspaceScopeChangedError } from './localWorkspaceOwner.ts';
import type { FollowUpGuard } from '../utils/sellerFollowUp.ts';
import type { PlanRecord } from '../utils/weeklyPlan';
import { readReviewPlanOrigin } from '../utils/reviewPlanDraft.ts';
import {
  claimLocalCollectionForUser,
  deleteCloudJsonRecordForCurrentUser,
  loadCloudJsonCollection,
  mergeCloudJsonRecords,
  syncCloudJsonCollectionForCurrentUser,
  sendOwedCloudJsonRecords,
} from './cloudJsonCollectionStore.ts';
import { invalidateWorkspaceCollection } from './workspaceDataCache.ts';
import { writeLocalRecords } from './localWriteGuard.ts';
import { normalizeActivityChannel } from '../utils/activityChannel.ts';
import { supabaseClient } from '../lib/supabaseClient.ts';

export const PLAN_ITEM_STORAGE_KEY = 'memoire.planItems.v1';
export const PLAN_ITEMS_UPDATED_EVENT = 'memoire:plan-items-updated';

/**
 * Holds the two things the plan board owns and nothing else: the operator's own
 * plan items, and the completion marks for items derived from the workspace.
 * Everything else the board shows is derived live, so this store can never
 * drift from the money spine.
 */
export function loadPlanItems(): PlanRecord[] {
  if (!canUseStorage()) return [];

  try {
    const raw = getWorkspaceBrowserStorage(true).getItem(PLAN_ITEM_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizePlanRecord)
      .filter((record): record is PlanRecord => Boolean(record))
      .sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return [];
  }
}

export async function loadPlanItemsForUser(userId: string) {
  const assertCurrent = guardLocalWorkspaceScope(userId);
  const local = loadPlanItems();
  const cloud = await loadCloudJsonCollection<PlanRecord>('plan_items', userId);
  assertCurrent();
  const recordsToMerge = claimLocalCollectionForUser('plan_items', userId) ? local.filter(isUserRecord) : [];
  const merged = mergeCloudJsonRecords(recordsToMerge, cloud)
    .map(sanitizePlanRecord)
    .filter((record): record is PlanRecord => Boolean(record));
  persistPlanItems(merged, false);
  sendOwedCloudJsonRecords('plan_items', userId, merged, cloud);
  return merged;
}

const loadsInFlight = new Map<string, Promise<PlanRecord[]>>();

/**
 * Single-flight, the same rule `hydrateWorkspacePreferences` already follows.
 *
 * Plan items answer "what is promised", so the surfaces that ask are no longer
 * only the Plan: the First Week strip, the Commitments panel and the thread
 * derivation all read them, and one visit to Today asked `plan_items` for the
 * same rows five times - five cloud reads, five merges and five writes back to
 * localStorage for an identical answer. Callers still each get a promise; one
 * request goes out.
 */
export async function loadPlanItemsForWorkspace(userId?: string | null, sampleDataActive = false) {
  if (!userId || sampleDataActive) return loadPlanItems();

  const existing = loadsInFlight.get(userId);
  if (existing) return existing;

  const promise = loadPlanItemsForUser(userId)
    .catch((error) => {
      if (error instanceof WorkspaceScopeChangedError) throw error;
      return loadPlanItems();
    })
    .finally(() => { loadsInFlight.delete(userId); });
  loadsInFlight.set(userId, promise);
  return promise;
}

export function savePlanItem(record: PlanRecord, options: { syncCloud?: boolean } = {}): PlanRecord[] {
  const existing = loadPlanItems().filter((item) => item.id !== record.id);
  return persistPlanItems([record, ...existing], options.syncCloud);
}

/** Confirm the explicit creation through the existing owner-scoped Plan table. */
export async function createReviewPlanItem(ownerId: string, record: PlanRecord, guard: FollowUpGuard): Promise<PlanRecord[] | null | 'changed'> {
  const assertCurrent = guardLocalWorkspaceScope(ownerId);
  if (!supabaseClient || !record.reviewProposal || record.done || record.isSample) throw new Error('Review draft cannot be saved.');
  if (guard) {
    const { data, error } = await supabaseClient.rpc('memoire_create_review_follow_up', {
      p_owner: ownerId, p_item: record, p_guard: guard,
    });
    assertCurrent();
    // Do not retry an uncertain or rejected guarded write through the generic insert.
    if (error) throw new Error('The guarded Plan write could not be confirmed.');
    if (data === 'changed') return 'changed';
    if (data === 'duplicate') return null;
    if (data !== 'created') throw new Error('Unknown review write result.');
  } else {
    const { data, error } = await supabaseClient.from('plan_items').upsert({
      user_id: ownerId, id: record.id, payload: record, created_at: record.createdAt, updated_at: record.updatedAt,
    }, { onConflict: 'user_id,id', ignoreDuplicates: true }).select('id').maybeSingle();
    assertCurrent();
    if (error) throw new Error('The Plan write could not be confirmed.');
    if (data?.id !== record.id) return null;
  }
  const existing = loadPlanItems();
  if (existing.some(item => item.id === record.id)) return existing;
  // The cloud write has already committed. A local cache failure cannot undo it.
  try { return savePlanItem(record, { syncCloud: false }); }
  catch { return [...existing, record]; }
}

export function deletePlanItem(recordId: string, options: { syncCloud?: boolean } = {}): PlanRecord[] {
  const existing = loadPlanItems();
  const removed = existing.find(item => item.id === recordId);
  const remaining = existing.filter(item => item.id !== recordId);
  if (removed?.completionRevision) {
    return persistPlanItems([...remaining, { ...removed, __deleted: true, updatedAt: new Date().toISOString() }], options.syncCloud);
  }
  const records = persistPlanItems(remaining, options.syncCloud);
  if (options.syncCloud !== false) deleteCloudJsonRecordForCurrentUser('plan_items', recordId);
  return records;
}

function persistPlanItems(records: PlanRecord[], syncCloud = true) {
  const sanitized = records
    .map(sanitizePlanRecord)
    .filter((record): record is PlanRecord => Boolean(record))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (canUseStorage()) {
    const result = writeLocalRecords(PLAN_ITEM_STORAGE_KEY, sanitized);
    if (!result.ok) throw new Error('Could not save this plan in the browser. Free storage or export a backup before retrying.');
    invalidateWorkspaceCollection('planItems');
    if (syncCloud) {
      syncCloudJsonCollectionForCurrentUser('plan_items', sanitized);
      invalidateWorkspaceCollection('planItems');
    }
    window.dispatchEvent(new CustomEvent(PLAN_ITEMS_UPDATED_EVENT, { detail: sanitized }));
  }
  return sanitized;
}

function sanitizePlanRecord(value: unknown): PlanRecord | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<PlanRecord>;
  const date = typeof candidate.date === 'string' ? candidate.date : '';
  const label = typeof candidate.label === 'string' ? candidate.label.trim() : '';
  if (!date || !label) return null;
  const now = new Date().toISOString();

  return {
    id: typeof candidate.id === 'string' && candidate.id ? candidate.id : `plan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    reviewProposal: readReviewPlanOrigin(candidate.reviewProposal),
    automation: candidate.automation && ['quote-followup', 'commitment-reminder'].includes(candidate.automation.rule)
      && ['key', 'sourceId', 'dueDate', 'runId'].every(key => typeof candidate.automation?.[key as keyof NonNullable<PlanRecord['automation']>] === 'string')
      ? { ...candidate.automation } : undefined,
    date,
    label,
    tag: typeof candidate.tag === 'string' ? candidate.tag.trim() : '',
    done: candidate.done === true,
    doneAt: typeof candidate.doneAt === 'string' ? candidate.doneAt : undefined,
    completionRevision: typeof candidate.completionRevision === 'string' ? candidate.completionRevision : undefined,
    completionActivityId: typeof candidate.completionActivityId === 'string' ? candidate.completionActivityId : undefined,
    derivedKey: typeof candidate.derivedKey === 'string' ? candidate.derivedKey : undefined,
    linkedDerivedKeys: Array.isArray(candidate.linkedDerivedKeys) ? [...new Set(candidate.linkedDerivedKeys.filter((key): key is string => typeof key === 'string' && key !== candidate.derivedKey))].slice(0, 50) : undefined,
    linkedOpportunityId: typeof candidate.linkedOpportunityId === 'string' ? candidate.linkedOpportunityId : undefined,
    linkedAccountName: typeof candidate.linkedAccountName === 'string' ? candidate.linkedAccountName : undefined,
    linkedBrand: typeof candidate.linkedBrand === 'string' ? candidate.linkedBrand : undefined,
    // Sanitizing rebuilds the record field by field, so a field missing from
    // this list is a field the store silently deletes on the next write - the
    // contact would save, survive one render, and be gone after a reload.
    linkedStakeholderName: typeof candidate.linkedStakeholderName === 'string' ? candidate.linkedStakeholderName : undefined,
    channel: normalizeActivityChannel(candidate.channel),
    suggestionKey: typeof candidate.suggestionKey === 'string' ? candidate.suggestionKey : undefined,
    dismissed: candidate.dismissed === true,
    createdAt: typeof candidate.createdAt === 'string' && candidate.createdAt ? candidate.createdAt : now,
    updatedAt: typeof candidate.updatedAt === 'string' && candidate.updatedAt ? candidate.updatedAt : now,
    source: candidate.source === 'demo' ? 'demo' : candidate.source === 'user' ? 'user' : undefined,
    isSample: candidate.isSample === true,
    // The tombstone. `buildPlanBoard` filters on it, and so do the follow-through
    // figures on Plan and the master dashboard - so the readers already assume
    // it survives a write, and until now it did not.
    __deleted: candidate.__deleted === true ? true : undefined,
  };
}

function isUserRecord(record: PlanRecord) {
  return record.source !== 'demo' && record.isSample !== true;
}

function canUseStorage() {
  return typeof window !== 'undefined' && Boolean(getWorkspaceBrowserStorage());
}
