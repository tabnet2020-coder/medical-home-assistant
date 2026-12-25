/**
 * Safe, Consent-Gated, Idempotent localStorage -> Supabase Migration Module
 * Medical Home Assistant (المساعد الطبي المنزلي)
 * Developer: Eng. Omar Al-Tabouni (المهندس عمر الطابوني)
 *
 * Safeguards:
 * - Never uploads any health data without explicit user consent.
 * - Non-destructive: preserves localStorage data and provides JSON backup export.
 * - Idempotent: deduplicates via `client_local_id` and merges health conditions
 *   instead of overwriting existing cloud records.
 * - Compatible with `supabase_schema_medical_home_assistant.sql` and strict RLS.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  PatientHealthCondition,
  SavedHistoryItem,
  LabAnalysisResult,
} from '../types';

export const LOCAL_STORAGE_KEYS = {
  HEALTH_CONDITIONS: 'user_patient_health_conditions',
  SCAN_HISTORY: 'medical_scan_history',
  DISCLAIMER_ACCEPTED: 'medical_disclaimer_accepted',
  MIGRATION_RECEIPT: 'medical_cloud_migration_v1',
} as const;

const ALLOWED_CONDITIONS: ReadonlySet<PatientHealthCondition> = new Set([
  'hypertension',
  'diabetes',
  'kidney',
  'pregnancy',
  'penicillin_allergy',
  'nsaid_allergy',
  'heart_disease',
]);

const ALLOWED_SCAN_TYPES: ReadonlySet<SavedHistoryItem['type']> = new Set([
  'medicine',
  'lab',
  'interaction',
  'prescription',
]);

const ALLOWED_LAB_STATUSES = new Set([
  'NORMAL',
  'HIGH',
  'LOW',
  'CRITICAL_HIGH',
  'CRITICAL_LOW',
  'ABNORMAL',
  'UNKNOWN',
]);

export interface LocalDataSnapshot {
  healthConditions: PatientHealthCondition[];
  scanHistory: SavedHistoryItem[];
  disclaimerAccepted: boolean;
}

export interface MigrationProgress {
  stage: 'consent' | 'profile' | 'scans' | 'lab_trends' | 'done';
  messageAr: string;
  percent: number;
}

export interface MigrationReport {
  success: boolean;
  defaultMemberId: string | null;
  mergedConditionsCount: number;
  migratedScans: number;
  skippedDuplicates: number;
  migratedLabTrends: number;
  errors: string[];
  completedAt: string;
}

export interface MigrationReceipt {
  version: 1;
  userId: string;
  migratedAt: string;
  migratedScans: number;
  skippedDuplicates: number;
}

/**
 * Safely reads and validates existing local health data from browser localStorage.
 */
export function readLocalMedicalSnapshot(): LocalDataSnapshot {
  let healthConditions: PatientHealthCondition[] = [];
  let scanHistory: SavedHistoryItem[] = [];
  let disclaimerAccepted = false;

  try {
    const rawCond = localStorage.getItem(LOCAL_STORAGE_KEYS.HEALTH_CONDITIONS);
    if (rawCond) {
      const parsed = JSON.parse(rawCond);
      if (Array.isArray(parsed)) {
        healthConditions = parsed.filter(
          (c): c is PatientHealthCondition =>
            typeof c === 'string' && ALLOWED_CONDITIONS.has(c as PatientHealthCondition)
        );
      }
    }
  } catch (err) {
    console.warn('Failed reading local health conditions:', err);
  }

  try {
    const rawHistory = localStorage.getItem(LOCAL_STORAGE_KEYS.SCAN_HISTORY);
    if (rawHistory) {
      const parsed = JSON.parse(rawHistory);
      if (Array.isArray(parsed)) {
        scanHistory = parsed.filter(
          (item): item is SavedHistoryItem =>
            Boolean(item) &&
            typeof item.id === 'string' &&
            item.id.trim().length > 0 &&
            typeof item.type === 'string' &&
            ALLOWED_SCAN_TYPES.has(item.type as SavedHistoryItem['type']) &&
            typeof item.title === 'string' &&
            Boolean(item.data)
        );
      }
    }
  } catch (err) {
    console.warn('Failed reading local scan history:', err);
  }

  try {
    disclaimerAccepted = Boolean(localStorage.getItem(LOCAL_STORAGE_KEYS.DISCLAIMER_ACCEPTED));
  } catch {
    disclaimerAccepted = false;
  }

  return {
    healthConditions: Array.from(new Set(healthConditions)),
    scanHistory,
    disclaimerAccepted,
  };
}

/**
 * Checks whether localStorage contains any migratable health conditions or scan items.
 */
export function hasPendingLocalData(): boolean {
  const snapshot = readLocalMedicalSnapshot();
  return snapshot.healthConditions.length > 0 || snapshot.scanHistory.length > 0;
}

/**
 * Reads the saved migration receipt if a migration was already completed on this device.
 */
export function getLocalMigrationReceipt(): MigrationReceipt | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEYS.MIGRATION_RECEIPT);
    return raw ? (JSON.parse(raw) as MigrationReceipt) : null;
  } catch {
    return null;
  }
}

/**
 * Exports a timestamped JSON backup of localStorage medical data before migration.
 */
export function exportLocalBackupJson(): void {
  const snapshot = readLocalMedicalSnapshot();
  const payload = {
    app: 'Medical Home Assistant (المساعد الطبي المنزلي)',
    exportedAt: new Date().toISOString(),
    schemaVersion: 1,
    data: snapshot,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `نسخة_احتياطية_المساعد_الطبي_${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Clears only the migration receipt flag (never deletes user health records).
 */
export function resetLocalMigrationReceipt(): void {
  try {
    localStorage.removeItem(LOCAL_STORAGE_KEYS.MIGRATION_RECEIPT);
  } catch {
    // ignore storage errors
  }
}

function safeIsoTimestamp(value?: string): string {
  if (!value) return new Date().toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function extractConfidence(data: any): number | null {
  const raw =
    typeof data?.confidenceScore === 'number'
      ? data.confidenceScore
      : typeof data?.overallConfidence === 'number'
        ? data.overallConfidence
        : null;
  if (raw === null) return null;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/**
 * Migrates local health conditions and scan history into Supabase safely and idempotently.
 *
 * @param supabase Authenticated Supabase client (anon key + active user session)
 * @param options.explicitConsent Must be `true` (confirmed by user in a consent modal)
 * @param options.defaultMemberName Optional display name for the default self profile
 * @param options.onProgress Optional progress callback for UI indicators
 */
export async function migrateLocalDataToSupabase(
  supabase: SupabaseClient,
  options: {
    explicitConsent: boolean;
    defaultMemberName?: string;
    onProgress?: (progress: MigrationProgress) => void;
  }
): Promise<MigrationReport> {
  const { explicitConsent, defaultMemberName = 'ملفي الشخصي', onProgress } = options;
  const errors: string[] = [];

  if (!explicitConsent) {
    throw new Error('يلزم الحصول على موافقة صريحة من المستخدم قبل رفع البيانات الصحية إلى السحابة.');
  }

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData?.user) {
    throw new Error('يرجى تسجيل الدخول أولاً قبل بدء ترحيل البيانات إلى السحابة.');
  }
  const userId = authData.user.id;
  const snapshot = readLocalMedicalSnapshot();

  // 1. Record explicit consent & disclaimer acceptance in public.profiles
  onProgress?.({
    stage: 'consent',
    messageAr: 'جارٍ تسجيل موافقة المزامنة السحابية...',
    percent: 15,
  });

  const nowIso = new Date().toISOString();
  const profilePatch: Record<string, unknown> = {
    cloud_sync_consent: true,
    consent_updated_at: nowIso,
  };
  if (snapshot.disclaimerAccepted) {
    profilePatch.disclaimer_accepted_at = nowIso;
  }

  const { error: profileError } = await supabase
    .from('profiles')
    .update(profilePatch)
    .eq('id', userId);

  if (profileError) {
    throw new Error(`تعذر تحديث حالة الموافقة في الملف الشخصي: ${profileError.message}`);
  }

  // 2. Upsert / merge default family member with local health conditions
  onProgress?.({
    stage: 'profile',
    messageAr: 'جارٍ مزامنة الملف الصحي التحذيري...',
    percent: 35,
  });

  let defaultMemberId: string | null = null;
  let mergedConditionsCount = 0;

  const { data: existingDefault, error: fetchMemberErr } = await supabase
    .from('family_members')
    .select('id, health_conditions')
    .eq('owner_user_id', userId)
    .eq('is_default', true)
    .maybeSingle();

  if (fetchMemberErr) {
    throw new Error(`تعذر قراءة الملف الصحي السحابي: ${fetchMemberErr.message}`);
  }

  if (existingDefault) {
    defaultMemberId = existingDefault.id;
    const cloudConditions: PatientHealthCondition[] = Array.isArray(existingDefault.health_conditions)
      ? existingDefault.health_conditions
      : [];
    const mergedConditions = Array.from(new Set([...cloudConditions, ...snapshot.healthConditions]));
    mergedConditionsCount = mergedConditions.length;

    const { error: updateMemberErr } = await supabase
      .from('family_members')
      .update({ health_conditions: mergedConditions })
      .eq('id', existingDefault.id)
      .eq('owner_user_id', userId);

    if (updateMemberErr) {
      errors.push(`تعذر دمج الحالات الصحية: ${updateMemberErr.message}`);
    }
  } else {
    mergedConditionsCount = snapshot.healthConditions.length;
    const { data: createdMember, error: createMemberErr } = await supabase
      .from('family_members')
      .insert({
        owner_user_id: userId,
        display_name: defaultMemberName.trim() || 'ملفي الشخصي',
        relation: 'self',
        health_conditions: snapshot.healthConditions,
        is_default: true,
      })
      .select('id')
      .single();

    if (createMemberErr || !createdMember) {
      throw new Error(`تعذر إنشاء الملف الصحي الافتراضي: ${createMemberErr?.message || 'خطأ غير متوقع'}`);
    }
    defaultMemberId = createdMember.id;
  }

  // 3. Deduplicate & batch-insert scan_history using client_local_id
  onProgress?.({
    stage: 'scans',
    messageAr: 'جارٍ فحص التكرارات ورفع سجل الفحوصات...',
    percent: 60,
  });

  let migratedScans = 0;
  let skippedDuplicates = 0;
  let migratedLabTrends = 0;

  const localIds = snapshot.scanHistory.map(item => item.id);
  const existingLocalIds = new Set<string>();

  if (localIds.length > 0) {
    // Query existing client_local_id in chunks of 100 to guarantee zero duplicates
    for (let i = 0; i < localIds.length; i += 100) {
      const idChunk = localIds.slice(i, i + 100);
      const { data: existingRows, error: existingErr } = await supabase
        .from('scan_history')
        .select('client_local_id')
        .eq('owner_user_id', userId)
        .in('client_local_id', idChunk);

      if (existingErr) {
        throw new Error(`تعذر التحقق من السجلات المرفوعة مسبقاً: ${existingErr.message}`);
      }

      for (const row of existingRows || []) {
        if (row.client_local_id) existingLocalIds.add(row.client_local_id);
      }
    }
  }

  const pendingItems = snapshot.scanHistory.filter(item => {
    if (existingLocalIds.has(item.id)) {
      skippedDuplicates += 1;
      return false;
    }
    return true;
  });

  const BATCH_SIZE = 25;
  const newlyInsertedLabScans: { scanId: string; item: SavedHistoryItem }[] = [];

  for (let i = 0; i < pendingItems.length; i += BATCH_SIZE) {
    const batch = pendingItems.slice(i, i + BATCH_SIZE);
    const rowsToInsert = batch.map(item => ({
      owner_user_id: userId,
      family_member_id: defaultMemberId,
      client_local_id: item.id,
      scan_type: item.type,
      title: item.title.trim().slice(0, 200) || 'فحص طبي',
      summary: item.summary || null,
      payload: item.data,
      confidence_score: extractConfidence(item.data),
      requires_confirmation: Boolean((item.data as any)?.requiresConfirmation),
      scanned_at: safeIsoTimestamp(item.timestamp),
    }));

    const { data: insertedRows, error: insertErr } = await supabase
      .from('scan_history')
      .insert(rowsToInsert)
      .select('id, client_local_id, scan_type');

    if (insertErr) {
      errors.push(`تعذر رفع دفعة من سجل الفحوصات: ${insertErr.message}`);
      continue;
    }

    migratedScans += (insertedRows || []).length;

    // Collect newly inserted lab scans to populate lab_metric_trends
    const itemByLocalId = new Map(batch.map(b => [b.id, b]));
    for (const inserted of insertedRows || []) {
      if (inserted.scan_type === 'lab' && inserted.client_local_id) {
        const original = itemByLocalId.get(inserted.client_local_id);
        if (original) {
          newlyInsertedLabScans.push({ scanId: inserted.id, item: original });
        }
      }
    }
  }

  // 4. Populate normalized lab_metric_trends for newly migrated lab reports
  if (newlyInsertedLabScans.length > 0) {
    onProgress?.({
      stage: 'lab_trends',
      messageAr: 'جارٍ حفظ مؤشرات التحاليل المخبرية للمتابعة الزمنية...',
      percent: 85,
    });

    const trendRows: Record<string, unknown>[] = [];
    for (const { scanId, item } of newlyInsertedLabScans) {
      const labData = item.data as LabAnalysisResult;
      const measuredAt = safeIsoTimestamp(labData?.testDate || item.timestamp);
      const tests = Array.isArray(labData?.tests) ? labData.tests : [];

      for (const t of tests) {
        const numericVal =
          typeof t.numericValue === 'number'
            ? t.numericValue
            : typeof t.extractedValue === 'number' && !Number.isNaN(t.extractedValue)
              ? t.extractedValue
              : null;

        const safeStatus = ALLOWED_LAB_STATUSES.has(t.status) ? t.status : 'UNKNOWN';

        trendRows.push({
          owner_user_id: userId,
          family_member_id: defaultMemberId,
          scan_history_id: scanId,
          test_code: String(t.code || 'TEST').slice(0, 40),
          test_name: String(t.testName || t.testNameAr || 'Lab Test').slice(0, 120),
          numeric_value: numericVal,
          raw_value: t.value !== undefined ? String(t.value) : String(t.extractedValue ?? ''),
          unit: t.unit || t.extractedUnit || null,
          reference_range: t.referenceRangeText || null,
          status: safeStatus,
          measured_at: measuredAt,
        });
      }
    }

    for (let i = 0; i < trendRows.length; i += 50) {
      const chunk = trendRows.slice(i, i + 50);
      const { error: trendErr } = await supabase.from('lab_metric_trends').insert(chunk);
      if (trendErr) {
        errors.push(`تعذر حفظ بعض مؤشرات التحاليل: ${trendErr.message}`);
      } else {
        migratedLabTrends += chunk.length;
      }
    }
  }

  // 5. Save non-destructive local receipt
  const completedAt = new Date().toISOString();
  const receipt: MigrationReceipt = {
    version: 1,
    userId,
    migratedAt: completedAt,
    migratedScans,
    skippedDuplicates,
  };

  try {
    localStorage.setItem(LOCAL_STORAGE_KEYS.MIGRATION_RECEIPT, JSON.stringify(receipt));
  } catch {
    // Non-fatal if storage quota is full
  }

  onProgress?.({
    stage: 'done',
    messageAr: 'اكتمل ترحيل البيانات الصحية إلى السحابة بأمان.',
    percent: 100,
  });

  return {
    success: errors.length === 0,
    defaultMemberId,
    mergedConditionsCount,
    migratedScans,
    skippedDuplicates,
    migratedLabTrends,
    errors,
    completedAt,
  };
}