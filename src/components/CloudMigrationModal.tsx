/**
 * Cloud Migration & Explicit Consent Modal (نافذة الترحيل السحابي الآمن)
 * Medical Home Assistant (المساعد الطبي المنزلي)
 * Developer: Eng. Omar Al-Tabouni (المهندس عمر الطابوني)
 *
 * Place this file in: src/components/CloudMigrationModal.tsx
 */

import React, { useState, useEffect } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CloudUpload,
  ShieldCheck,
  Download,
  CheckCircle2,
  AlertCircle,
  X,
  FileText,
  HeartPulse,
  Lock,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  readLocalMedicalSnapshot,
  getLocalMigrationReceipt,
  exportLocalBackupJson,
  migrateLocalDataToSupabase,
  type LocalDataSnapshot,
  type MigrationProgress,
  type MigrationReport,
  type MigrationReceipt,
} from '../utils/supabaseLocalMigration';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  supabase: SupabaseClient;
  onMigrationComplete?: (report: MigrationReport) => void;
}

export const CloudMigrationModal: React.FC<Props> = ({
  isOpen,
  onClose,
  supabase,
  onMigrationComplete,
}) => {
  const [snapshot, setSnapshot] = useState<LocalDataSnapshot | null>(null);
  const [previousReceipt, setPreviousReceipt] = useState<MigrationReceipt | null>(null);
  const [defaultMemberName, setDefaultMemberName] = useState('ملفي الشخصي');
  const [hasExplicitConsent, setHasExplicitConsent] = useState(false);
  const [backupDownloaded, setBackupDownloaded] = useState(false);

  const [isMigrating, setIsMigrating] = useState(false);
  const [progress, setProgress] = useState<MigrationProgress | null>(null);
  const [report, setReport] = useState<MigrationReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSnapshot(readLocalMedicalSnapshot());
      setPreviousReceipt(getLocalMigrationReceipt());
      setError(null);
      setReport(null);
      setProgress(null);
      setHasExplicitConsent(false);
      setBackupDownloaded(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const totalConditions = snapshot?.healthConditions.length ?? 0;
  const totalScans = snapshot?.scanHistory.length ?? 0;
  const hasAnythingToMigrate = totalConditions > 0 || totalScans > 0;

  const handleDownloadBackup = () => {
    exportLocalBackupJson();
    setBackupDownloaded(true);
  };

  const handleStartMigration = async () => {
    if (!hasExplicitConsent || isMigrating) return;

    setIsMigrating(true);
    setError(null);
    setReport(null);
    setProgress({
      stage: 'consent',
      messageAr: 'جارٍ تجهيز البيانات للترحيل الآمن...',
      percent: 5,
    });

    try {
      const result = await migrateLocalDataToSupabase(supabase, {
        explicitConsent: true,
        defaultMemberName,
        onProgress: nextProgress => setProgress(nextProgress),
      });

      setReport(result);
      setPreviousReceipt(getLocalMigrationReceipt());
      onMigrationComplete?.(result);
    } catch (err: any) {
      setError(err?.message || 'حدث خطأ غير متوقع أثناء ترحيل البيانات. بياناتك المحلية محفوظة ولم تتأثر.');
      setProgress(null);
    } finally {
      setIsMigrating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs animate-in fade-in duration-150">
      <div
        className="bg-white rounded-2xl max-w-xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh] text-right"
        dir="rtl"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-emerald-950 to-slate-900 px-6 py-4 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center">
              <CloudUpload className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h3 className="font-extrabold text-base sm:text-lg">المزامنة السحابية الآمنة للبيانات</h3>
              <p className="text-xs text-slate-300">ترحيل الملف الصحي وسجل الفحوصات إلى حسابك الخاص دون تكرار</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isMigrating}
            aria-label="إغلاق النافذة"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {/* Local Data Summary */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-center">
              <span className="text-xs font-bold text-emerald-800 flex items-center justify-center gap-1.5">
                <HeartPulse className="w-4 h-4" />
                حالات الملف الصحي
              </span>
              <p className="text-2xl font-black text-emerald-950 mt-1 font-mono">{totalConditions}</p>
            </div>

            <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200 text-center">
              <span className="text-xs font-bold text-blue-800 flex items-center justify-center gap-1.5">
                <FileText className="w-4 h-4" />
                سجلات الفحوصات المحلية
              </span>
              <p className="text-2xl font-black text-blue-950 mt-1 font-mono">{totalScans}</p>
            </div>
          </div>

          {/* Previous Migration Receipt */}
          {previousReceipt && !report && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-start gap-2.5">
              <RefreshCw className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-slate-800">
                  تمت مزامنة سابقة بتاريخ {new Date(previousReceipt.migratedAt).toLocaleString('ar-LY')}
                </p>
                <p className="mt-0.5">
                  يمكنك إعادة التشغيل بأمان لرفع أي فحوصات جديدة فقط؛ سيتجاهل النظام السجلات المرفوعة سابقاً تلقائياً.
                </p>
              </div>
            </div>
          )}

          {/* Step 1: Optional Local JSON Backup */}
          <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200/90 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-xs sm:text-sm font-black text-amber-950">
                  1. نسخة احتياطية محلية (مُوصى بها قبل الترحيل)
                </h4>
                <p className="text-xs text-amber-900/80 mt-1 leading-relaxed">
                  احفظ ملف JSON على جهازك كنسخة احتياطية؛ لن يقوم التطبيق بحذف بيانات المتصفح بعد الترحيل.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleDownloadBackup}
              disabled={!hasAnythingToMigrate || isMigrating}
              className="w-full sm:w-auto px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{backupDownloaded ? 'تم تنزيل النسخة الاحتياطية ✓' : 'تنزيل نسخة احتياطية (JSON)'}</span>
            </button>
          </div>

          {/* Step 2: Default Profile Name */}
          {!report && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">
                اسم الملف الصحي الافتراضي في حسابك العائلي:
              </label>
              <input
                type="text"
                value={defaultMemberName}
                onChange={e => setDefaultMemberName(e.target.value)}
                disabled={isMigrating}
                maxLength={100}
                placeholder="مثال: ملفي الشخصي أو ملف الوالد"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          )}

          {/* Step 3: Explicit Consent Box */}
          {!report && (
            <label className="flex items-start gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer hover:border-emerald-400 transition-colors">
              <input
                type="checkbox"
                checked={hasExplicitConsent}
                onChange={e => setHasExplicitConsent(e.target.checked)}
                disabled={isMigrating}
                className="mt-1 w-4 h-4 accent-emerald-600 rounded cursor-pointer shrink-0"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                <strong className="text-slate-900 flex items-center gap-1 mb-1">
                  <Lock className="w-3.5 h-3.5 text-emerald-700" />
                  موافقة صريحة على المزامنة السحابية:
                </strong>
                أوافق صراحةً على رفع حالتي الصحية وسجل فحوصاتي المحفوظ محلياً إلى حسابي الشخصي المحمي بسياسات
                عزل البيانات (RLS) على Supabase، مع علمي أنني أستطيع حذف بياناتي السحابية في أي وقت.
              </span>
            </label>
          )}

          {/* Progress Bar */}
          {progress && (
            <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-bold text-emerald-900">
                <span className="flex items-center gap-2">
                  {isMigrating ? (
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  )}
                  {progress.messageAr}
                </span>
                <span className="font-mono">{progress.percent}%</span>
              </div>

              <div className="w-full h-2.5 bg-emerald-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Error Banner */}
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {/* Completion Report */}
          {report && (
            <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-300 space-y-3">
              <div className="flex items-center gap-2 text-emerald-900 font-black text-sm">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <span>
                  {report.success
                    ? 'تم الترحيل السحابي بنجاح وبأمان تام'
                    : 'اكتمل الترحيل مع بعض الملاحظات'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                <div className="bg-white p-2.5 rounded-xl border border-emerald-200">
                  <span className="text-slate-500 block">فحوصات مرفوعة</span>
                  <strong className="text-base font-mono text-emerald-700">{report.migratedScans}</strong>
                </div>
                <div className="bg-white p-2.5 rounded-xl border border-emerald-200">
                  <span className="text-slate-500 block">مكررات تم تخطيها</span>
                  <strong className="text-base font-mono text-slate-700">{report.skippedDuplicates}</strong>
                </div>
                <div className="bg-white p-2.5 rounded-xl border border-emerald-200">
                  <span className="text-slate-500 block">مؤشرات مخبرية</span>
                  <strong className="text-base font-mono text-teal-700">{report.migratedLabTrends}</strong>
                </div>
                <div className="bg-white p-2.5 rounded-xl border border-emerald-200">
                  <span className="text-slate-500 block">حالات مدمجة</span>
                  <strong className="text-base font-mono text-blue-700">{report.mergedConditionsCount}</strong>
                </div>
              </div>

              {report.errors.length > 0 && (
                <ul className="text-xs text-rose-700 list-disc pr-5 space-y-1">
                  {report.errors.map((msg, idx) => (
                    <li key={idx}>{msg}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isMigrating}
            className="px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 text-slate-700 text-xs sm:text-sm font-bold cursor-pointer"
          >
            {report ? 'إغلاق' : 'إلغاء'}
          </button>

          {!report && (
            <button
              type="button"
              onClick={handleStartMigration}
              disabled={!hasExplicitConsent || !hasAnythingToMigrate || isMigrating}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 shadow-sm transition-colors cursor-pointer"
            >
              {isMigrating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جارٍ الترحيل...</span>
                </>
              ) : (
                <>
                  <CloudUpload className="w-4 h-4" />
                  <span>بدء الترحيل الآمن الآن</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};