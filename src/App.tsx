/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Header,
  ActiveTab
} from './components/Header';
import { DisclaimerModal } from './components/DisclaimerModal';
import { ImageCaptureAndEnhancer } from './components/ImageCaptureAndEnhancer';
import { MedicineAnalyzer } from './components/MedicineAnalyzer';
import { LabAnalyzer } from './components/LabAnalyzer';
import { MedicineDirectory } from './components/MedicineDirectory';
import { LabReferenceGuide } from './components/LabReferenceGuide';
import { ScanHistoryModal } from './components/ScanHistoryModal';
import { HealthTipBanner } from './components/HealthTipBanner';
import { MedicineDetailPage } from './components/MedicineDetailPage';
import { ChangelogModal } from './components/ChangelogModal';
import { DrugInteractionChecker } from './components/DrugInteractionChecker';
import { PrescriptionReader } from './components/PrescriptionReader';
import { DynamicHomeHub } from './components/DynamicHomeHub';
import { AdminDashboardModal } from './components/AdminDashboardModal';
import { useSecretAdminTrigger } from './hooks/useSecretAdminTrigger';
import { APP_CURRENT_VERSION } from './data/changelog';
import {
  sampleMedicineDemos,
  sampleLabDemos,
  medicinesList,
  activeIngredientsList
} from './data/medicalDatabase';
import {
  MedicineAnalysisResult,
  LabAnalysisResult,
  DrugInteractionResult,
  PrescriptionAnalysisResult,
  SavedHistoryItem,
  Medicine,
  PatientHealthCondition
} from './types';
import {
  Pill,
  FileSpreadsheet,
  AlertCircle,
  RefreshCw,
  GitCommit,
  Printer,
  AlertTriangle
} from 'lucide-react';

// Fast client-side memory cache to eliminate waiting on repeat scans
const medicineScanCache = new Map<string, MedicineAnalysisResult>();
const labScanCache = new Map<string, LabAnalysisResult>();

const quickImageKey = (prefix: string, b64: string, extra = '') =>
  `${prefix}:${b64.length}:${b64.slice(0, 64)}:${b64.slice(-64)}:${extra}`;

async function fetchJsonWithTimeout<T>(
  url: string,
  body: Record<string, unknown>,
  timeoutMs = 28000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData.error || 'تعذر إتمام الفحص من الخادم.');
    }
    return (await response.json()) as T;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('استغرق الخادم وقتاً أطول من المعتاد (قد يكون في وضع السكون). اضغط مرة أخرى وسيكتمل الفحص فوراً.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('medicine');
  const [isDisclaimerOpen, setIsDisclaimerOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isChangelogOpen, setIsChangelogOpen] = useState(false);
  const [isAdminDashboardOpen, setIsAdminDashboardOpen] = useState(false);
  const [maintenanceBanner, setMaintenanceBanner] = useState<string | null>(null);
  const [selectedMedicineDetail, setSelectedMedicineDetail] = useState<Medicine | null>(null);
  const [savedHistory, setSavedHistory] = useState<SavedHistoryItem[]>([]);

  // Secret hidden trigger (5 taps on logo/founder name, Ctrl+Shift+A, or #admin-console)
  const { handleSecretTap } = useSecretAdminTrigger({
    onUnlock: () => setIsAdminDashboardOpen(true),
  });

  // Patient Warning Health Profile
  const [patientConditions, setPatientConditions] = useState<PatientHealthCondition[]>(() => {
    try {
      const stored = localStorage.getItem('user_patient_health_conditions');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  // Flow states
  const [isAnalyzingMedicine, setIsAnalyzingMedicine] = useState(false);
  const [medicineLoadingStage, setMedicineLoadingStage] = useState('');
  const [medicineResult, setMedicineResult] = useState<MedicineAnalysisResult | null>(null);
  const [medicineError, setMedicineError] = useState<string | null>(null);

  const [isAnalyzingLab, setIsAnalyzingLab] = useState(false);
  const [labLoadingStage, setLabLoadingStage] = useState('');
  const [labResult, setLabResult] = useState<LabAnalysisResult | null>(null);
  const [labError, setLabError] = useState<string | null>(null);

  // States for restoring history in interaction and prescription tabs
  const [interactionResult, setInteractionResult] = useState<DrugInteractionResult | null>(null);
  const [prescriptionResult, setPrescriptionResult] = useState<PrescriptionAnalysisResult | null>(null);

  // Initialize disclaimer, history, silent visitor ping & Render pre-warming
  useEffect(() => {
    try {
      const accepted = localStorage.getItem('medical_disclaimer_accepted');
      if (!accepted) {
        setIsDisclaimerOpen(true);
      }
    } catch (e) {
      console.warn('LocalStorage unavailable for disclaimer check:', e);
      setIsDisclaimerOpen(true);
    }

    try {
      const storedHistory = localStorage.getItem('medical_scan_history');
      if (storedHistory) {
        setSavedHistory(JSON.parse(storedHistory));
      }
    } catch (e) {
      console.error('Failed to parse saved history:', e);
    }

    // Pre-warm Render server immediately upon opening app
    const wakeServer = () => {
      fetch('/api/health', { method: 'GET', cache: 'no-store' })
        .then(r => r.json())
        .then(info => {
          if (info?.maintenanceMode) {
            setMaintenanceBanner(info.maintenanceMessageAr || 'التطبيق قيد التحديث السريع.');
          } else {
            setMaintenanceBanner(null);
          }
        })
        .catch(() => {});
    };

    wakeServer();

    // Keep server warm every 10 minutes while tab is active
    const keepAliveTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        wakeServer();
      }
    }, 10 * 60 * 1000);

    // Silent background visitor logging (no visible UI counter)
    fetch('/api/log-visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'page_load', details: 'تصفح التطبيق' })
    }).catch(() => {});

    return () => clearInterval(keepAliveTimer);
  }, []);

  const handleToggleCondition = (condition: PatientHealthCondition) => {
    const updated = patientConditions.includes(condition)
      ? patientConditions.filter(c => c !== condition)
      : [...patientConditions, condition];

    setPatientConditions(updated);
    try {
      localStorage.setItem('user_patient_health_conditions', JSON.stringify(updated));
    } catch (e) {
      console.warn('Failed saving health profile:', e);
    }
  };

  const handleAcceptDisclaimer = () => {
    try {
      localStorage.setItem('medical_disclaimer_accepted', 'true');
    } catch (e) {
      console.warn('Failed to save disclaimer acceptance to localStorage:', e);
    }
    setIsDisclaimerOpen(false);
  };

  // Save scan result to history safely
  const handleSaveMedicineResult = (res: MedicineAnalysisResult) => {
    const newItem: SavedHistoryItem = {
      id: `med-${Date.now()}`,
      type: 'medicine',
      title: res.detectedTradeName,
      timestamp: new Date().toISOString(),
      summary: `المادة: ${res.detectedActiveIngredient} • ${res.commercialAlternatives.length} بدائل مطابقة`,
      data: res
    };
    const updated = [newItem, ...savedHistory];
    setSavedHistory(updated);
    try {
      localStorage.setItem('medical_scan_history', JSON.stringify(updated));
    } catch (e) {
      console.warn('Failed to persist scan history:', e);
    }
  };

  const handleSaveLabResult = (res: LabAnalysisResult) => {
    const newItem: SavedHistoryItem = {
      id: `lab-${Date.now()}`,
      type: 'lab',
      title: `تقرير تحاليل (${res.tests.length} فحص)`,
      timestamp: new Date().toISOString(),
      summary: `${res.normalCount} سليم، ${res.highCount} مرتفع، ${res.lowCount} منخفض`,
      data: res
    };
    const updated = [newItem, ...savedHistory];
    setSavedHistory(updated);
    try {
      localStorage.setItem('medical_scan_history', JSON.stringify(updated));
    } catch (e) {
      console.warn('Failed to persist scan history:', e);
    }
  };

  const handleSaveInteractionResult = (res: DrugInteractionResult) => {
    const newItem: SavedHistoryItem = {
      id: `interaction-${Date.now()}`,
      type: 'interaction',
      title: `فحص تعارض: ${res.medicinesChecked.join(' + ')}`,
      timestamp: new Date().toISOString(),
      summary: res.summaryAr.slice(0, 100) + '...',
      data: res
    };
    const updated = [newItem, ...savedHistory];
    setSavedHistory(updated);
    try {
      localStorage.setItem('medical_scan_history', JSON.stringify(updated));
    } catch (e) {
      console.warn('Failed to persist scan history:', e);
    }
  };

  const handleSavePrescriptionResult = (res: PrescriptionAnalysisResult) => {
    const list = res.medicines || res.items || res.medications || [];
    const doc = res.doctorName || res.doctorOrClinicName || (list.length > 0 ? 'طبيب استشاري' : 'روشتة طبية');
    const newItem: SavedHistoryItem = {
      id: `rx-${Date.now()}`,
      type: 'prescription',
      title: `روشتة: ${doc} (${list.length} أدوية)`,
      timestamp: new Date().toISOString(),
      summary: list.length > 0
        ? `الأدوية: ${list.map(m => m.arabicName || m.nameAr || m.tradeName || m.name || m.extractedName || m.nameEn).join('، ')}`
        : 'لم تسجل أدوية مؤكدة في هذا الفحص',
      data: res
    };
    const updated = [newItem, ...savedHistory];
    setSavedHistory(updated);
    try {
      localStorage.setItem('medical_scan_history', JSON.stringify(updated));
    } catch (e) {
      console.warn('Failed to persist scan history:', e);
    }
  };

  const handleDeleteHistoryItem = (id: string) => {
    const updated = savedHistory.filter(i => i.id !== id);
    setSavedHistory(updated);
    try {
      localStorage.setItem('medical_scan_history', JSON.stringify(updated));
    } catch (e) {
      console.warn('Failed to update scan history:', e);
    }
  };

  const handleClearHistory = () => {
    setSavedHistory([]);
    try {
      localStorage.removeItem('medical_scan_history');
    } catch (e) {
      console.warn('Failed to clear scan history:', e);
    }
  };

  // Trigger analysis for Medicine (with instant cache, progress stages, and fast timeout)
  const handleAnalyzeMedicine = async (base64Image: string, enhancementDetails: string) => {
    const cacheKey = quickImageKey('med', base64Image, patientConditions.join(','));
    const cached = medicineScanCache.get(cacheKey);
    if (cached) {
      setMedicineResult(cached);
      setMedicineError(null);
      return;
    }

    setIsAnalyzingMedicine(true);
    setMedicineError(null);
    setMedicineLoadingStage('جاري إرسال الصورة المضغوطة للتعرف السريع على الدواء...');

    const stageTimer = setTimeout(() => {
      setMedicineLoadingStage('جاري تدقيق المادة الفعالة والبدائل التجارية والتحقق من ملفك الصحي...');
    }, 3000);

    try {
      const data = await fetchJsonWithTimeout<MedicineAnalysisResult>(
        '/api/analyze-medicine',
        {
          imageBase64: base64Image,
          mimeType: 'image/jpeg',
          enhancementDetails,
          patientConditions
        },
        26000
      );

      medicineScanCache.set(cacheKey, data);
      setMedicineResult(data);

      fetch('/api/log-visit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'scan_medicine',
          actionLabel: 'فحص دواء بالكاميرا',
          details: data.detectedTradeName
        })
      }).catch(() => {});
    } catch (err: any) {
      console.error('Error analyzing medicine:', err);
      setMedicineError(err.message || 'حدث خطأ أثناء فحص صورة الدواء.');
    } finally {
      clearTimeout(stageTimer);
      setIsAnalyzingMedicine(false);
      setMedicineLoadingStage('');
    }
  };

  // Barcode search trigger (Local-First instant check before server call)
  const handleBarcodeSearch = async (barcode: string) => {
    setIsAnalyzingMedicine(true);
    setMedicineError(null);
    setMedicineLoadingStage('جاري مطابقة الباركود في قاعدة الأدوية...');
    try {
      const data = await fetchJsonWithTimeout<MedicineAnalysisResult>(
        '/api/search-barcode',
        {
          barcode,
          patientConditions
        },
        15000
      );
      setMedicineResult(data);

      fetch('/api/log-visit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'scan_barcode',
          actionLabel: 'بحث باركود دواء',
          details: `${data.detectedTradeName} (${barcode})`
        })
      }).catch(() => {});
    } catch (err: any) {
      setMedicineError(err.message || `لم يتم العثور على دواء مسجل بالباركود: ${barcode}`);
    } finally {
      setIsAnalyzingMedicine(false);
      setMedicineLoadingStage('');
    }
  };

  // Select Sample Medicine
  const handleSelectMedicineSample = async (sampleId: string) => {
    const sample = sampleMedicineDemos.find(s => s.id === sampleId);
    if (!sample) return;

    setIsAnalyzingMedicine(true);
    setMedicineError(null);
    try {
      const data = await fetchJsonWithTimeout<MedicineAnalysisResult>(
        '/api/analyze-medicine',
        {
          manualQuery: sample.mockData.tradeName,
          patientConditions
        },
        15000
      );
      setMedicineResult(data);
    } catch {
      setMedicineError('تعذر فحص العينة التجريبية.');
    } finally {
      setIsAnalyzingMedicine(false);
    }
  };

  // Trigger analysis for Lab (with instant cache, progress stages, and fast timeout)
  const handleAnalyzeLab = async (base64Image: string, enhancementDetails: string) => {
    const cacheKey = quickImageKey('lab', base64Image);
    const cached = labScanCache.get(cacheKey);
    if (cached) {
      setLabResult(cached);
      setLabError(null);
      return;
    }

    setIsAnalyzingLab(true);
    setLabError(null);
    setLabLoadingStage('جاري إرسال ورقة التحاليل لقراءة القيم والأرقام بدقة...');

    const stageTimer = setTimeout(() => {
      setLabLoadingStage('جاري تدقيق النتائج حسابياً ومقارنتها بالنطاق المرجعي المعتمد...');
    }, 3500);

    try {
      const data = await fetchJsonWithTimeout<LabAnalysisResult>(
        '/api/analyze-lab',
        {
          imageBase64: base64Image,
          mimeType: 'image/jpeg',
          enhancementDetails
        },
        28000
      );

      labScanCache.set(cacheKey, data);
      setLabResult(data);

      fetch('/api/log-visit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'scan_lab',
          actionLabel: 'فحص ورقة تحاليل',
          details: `${data.tests.length} فحص مستخرج`
        })
      }).catch(() => {});
    } catch (err: any) {
      console.error('Error analyzing lab sheet:', err);
      setLabError(err.message || 'حدث خطأ أثناء قراءة ورقة التحاليل.');
    } finally {
      clearTimeout(stageTimer);
      setIsAnalyzingLab(false);
      setLabLoadingStage('');
    }
  };

  // Select Sample Lab
  const handleSelectLabSample = async (sampleId: string) => {
    const sample = sampleLabDemos.find(s => s.id === sampleId);
    if (!sample) return;

    setIsAnalyzingLab(true);
    setLabError(null);
    try {
      const data = await fetchJsonWithTimeout<LabAnalysisResult>(
        '/api/analyze-lab',
        {
          preselectedTests: sample.tests.map(t => ({
            testName: t.code,
            code: t.code,
            value: t.value,
            unit: t.unit,
            confidence: 96
          }))
        },
        15000
      );
      setLabResult(data);
    } catch {
      setLabError('تعذر قراءة العينة المخبرية التجريبية.');
    } finally {
      setIsAnalyzingLab(false);
    }
  };

  // Manual inline update of lab value if user corrects a digit (e.g. 7 vs 1)
  const handleUpdateLabItemValue = (testId: string, newValue: number) => {
    if (!labResult) return;
    const updatedTests = labResult.tests.map(t => {
      if (t.id === testId) {
        let status = t.status;
        let explanation = t.simplifiedExplanationAr;
        const min = typeof t.minValue === 'number' ? t.minValue : t.refData?.minValue ?? null;
        const max = typeof t.maxValue === 'number' ? t.maxValue : t.refData?.maxValue ?? null;

        if (min !== null && max !== null && min < max) {
          if (newValue < min) {
            status = 'LOW';
            explanation = `القيمة (${newValue} ${t.extractedUnit || ''}) أقل من المعدل الطبيعي (${min} - ${max}). ${t.refData?.lowMeaningAr || ''}`;
          } else if (newValue > max) {
            status = 'HIGH';
            explanation = `القيمة (${newValue} ${t.extractedUnit || ''}) أعلى من المعدل الطبيعي (${min} - ${max}). ${t.refData?.highMeaningAr || ''}`;
          } else {
            status = 'NORMAL';
            explanation = `القيمة (${newValue} ${t.extractedUnit || ''}) ضمن النطاق الطبيعي (${min} - ${max}). ${t.refData?.normalDescriptionAr || ''}`;
          }
        }
        return {
          ...t,
          extractedValue: newValue,
          value: newValue,
          numericValue: newValue,
          status,
          simplifiedExplanationAr: explanation,
          confidence: 100
        };
      }
      return t;
    });

    const normalCount = updatedTests.filter(t => t.status === 'NORMAL').length;
    const highCount = updatedTests.filter(t => t.status === 'HIGH' || t.status === 'CRITICAL_HIGH').length;
    const lowCount = updatedTests.filter(t => t.status === 'LOW' || t.status === 'CRITICAL_LOW').length;

    setLabResult({
      ...labResult,
      tests: updatedTests,
      normalCount,
      highCount,
      lowCount,
      overallSummaryAr: `تم تحديث النتائج يدوياً وتدقيقها: (${normalCount}) سليم، (${highCount}) مرتفع، (${lowCount}) منخفض.`
    });
  };

  const handleSaveMedicineFromDetail = (med: Medicine) => {
    const active = activeIngredientsList.find(a => a.id === med.activeIngredientId);
    const alts = medicinesList.filter(
      m => m.activeIngredientId === med.activeIngredientId && m.id !== med.id
    );
    const resultToSave: MedicineAnalysisResult = {
      detectedTradeName: med.tradeNameAr,
      detectedActiveIngredient: active?.nameAr || '',
      detectedManufacturer: med.manufacturer,
      detectedStrength: med.strength,
      detectedDosageForm: med.dosageForm,
      confidenceScore: 100,
      textClarity: 'high',
      matchedMedicine: med,
      activeIngredientData: active || undefined,
      commercialAlternatives: alts,
      indicationsSummary: active ? active.indications : [],
      sideEffectsSummary: active ? active.sideEffects : [],
      safetyWarnings: active ? active.warnings : [],
      requiresConfirmation: false,
      timestamp: new Date().toISOString()
    };
    handleSaveMedicineResult(resultToSave);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-['Cairo',sans-serif] text-right overflow-x-hidden w-full" dir="rtl">
      {/* 1. Top Header Navigation */}
      <Header
        activeTab={activeTab}
        setActiveTab={(tab) => {
          setSelectedMedicineDetail(null);
          setActiveTab(tab);
        }}
        onOpenHistory={() => setIsHistoryOpen(true)}
        savedCount={savedHistory.length}
        onOpenChangelog={() => setIsChangelogOpen(true)}
        onSecretLogoTap={handleSecretTap}
      />

      {/* Optional Maintenance Notice controlled from Admin Panel */}
      {maintenanceBanner && (
        <div className="bg-amber-100 border-b border-amber-300 px-4 py-2.5 text-center text-xs font-bold text-amber-950 flex items-center justify-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>{maintenanceBanner}</span>
        </div>
      )}

      {/* 2. Main Content Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 flex-1 w-full space-y-6">
        {selectedMedicineDetail ? (
          <MedicineDetailPage
            medicine={selectedMedicineDetail}
            onBack={() => setSelectedMedicineDetail(null)}
            onSelectMedicine={(med) => setSelectedMedicineDetail(med)}
            onSaveToHistory={handleSaveMedicineFromDetail}
          />
        ) : (
          <>
            <DynamicHomeHub
              onNavigateTab={(tab) => {
                setSelectedMedicineDetail(null);
                setActiveTab(tab);
              }}
              activeConditions={patientConditions}
              onToggleCondition={handleToggleCondition}
            />

            <HealthTipBanner />

            {/* TAB 1: MEDICINE UNIT */}
            {activeTab === 'medicine' && (
              <div className="space-y-6">
                <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                        <Pill className="w-6 h-6 text-emerald-600 rotate-45" />
                        <span>وحدة فحص الأدوية واستخراج البدائل التجارية</span>
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-2xl leading-relaxed">
                        وجّه كاميرا هاتفك نحو علبة الدواء أو ابحث بالباركود؛ سيتعرف النظام تلقائياً على الاسم التجاري، المادة الفعالة، والبدائل المتطابقة مع مراعاة ملفك الصحي التحذيري.
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {medicineResult && (
                        <button
                          onClick={() => setMedicineResult(null)}
                          className="px-4 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
                        >
                          فحص دواء آخر +
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {isAnalyzingMedicine && medicineLoadingStage && (
                  <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 text-xs font-bold flex items-center gap-2.5">
                    <RefreshCw className="w-4 h-4 text-emerald-600 animate-spin shrink-0" />
                    <span>{medicineLoadingStage}</span>
                  </div>
                )}

                {medicineError && (
                  <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-800 text-xs flex items-center gap-2.5">
                    <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                    <span>{medicineError}</span>
                  </div>
                )}

                {!medicineResult ? (
                  <ImageCaptureAndEnhancer
                    mode="medicine"
                    onImageReady={handleAnalyzeMedicine}
                    onBarcodeSearch={handleBarcodeSearch}
                    samples={sampleMedicineDemos}
                    onSelectSample={handleSelectMedicineSample}
                    isAnalyzing={isAnalyzingMedicine}
                  />
                ) : (
                  <MedicineAnalyzer
                    result={medicineResult}
                    onOpenMedicineDetail={(med) => setSelectedMedicineDetail(med)}
                    onSelectAlternative={med => {
                      const active = activeIngredientsList.find(a => a.id === med.activeIngredientId);
                      const alts = medicinesList.filter(
                        m => m.activeIngredientId === med.activeIngredientId && m.id !== med.id
                      );
                      setMedicineResult({
                        detectedTradeName: med.tradeNameAr,
                        detectedActiveIngredient: active?.nameAr || '',
                        detectedManufacturer: med.manufacturer,
                        detectedStrength: med.strength,
                        detectedDosageForm: med.dosageForm,
                        confidenceScore: 98,
                        textClarity: 'high',
                        matchedMedicine: med,
                        activeIngredientData: active || undefined,
                        commercialAlternatives: alts,
                        indicationsSummary: active ? active.indications : [],
                        sideEffectsSummary: active ? active.sideEffects : [],
                        safetyWarnings: active ? active.warnings : [],
                        requiresConfirmation: false,
                        timestamp: new Date().toISOString()
                      });
                    }}
                    onSaveResult={handleSaveMedicineResult}
                  />
                )}
              </div>
            )}

            {/* TAB 2: LAB TEST UNIT */}
            {activeTab === 'lab' && (
              <div className="space-y-6">
                <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                        <FileSpreadsheet className="w-6 h-6 text-teal-600" />
                        <span>وحدة قراءة وتفسير التحاليل الطبية المخبرية</span>
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-2xl leading-relaxed">
                        التقط صورة لورقة تقرير المختبر أو ارفع ملف التحاليل؛ سيستخلص النظام أسماء الفحوصات والنتائج الرقمية، ويقارنها بالنسب المرجعية مع إمكانية تعديل الأرقام يدوياً.
                      </p>
                    </div>

                    {labResult && (
                      <button
                        onClick={() => setLabResult(null)}
                        className="px-4 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
                      >
                        فحص تقرير آخر +
                      </button>
                    )}
                  </div>
                </div>

                {isAnalyzingLab && labLoadingStage && (
                  <div className="p-4 bg-teal-50 border border-teal-200 rounded-xl text-teal-900 text-xs font-bold flex items-center gap-2.5">
                    <RefreshCw className="w-4 h-4 text-teal-600 animate-spin shrink-0" />
                    <span>{labLoadingStage}</span>
                  </div>
                )}

                {labError && (
                  <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-800 text-xs flex items-center gap-2.5">
                    <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                    <span>{labError}</span>
                  </div>
                )}

                {!labResult ? (
                  <ImageCaptureAndEnhancer
                    mode="lab"
                    onImageReady={handleAnalyzeLab}
                    samples={sampleLabDemos}
                    onSelectSample={handleSelectLabSample}
                    isAnalyzing={isAnalyzingLab}
                  />
                ) : (
                  <LabAnalyzer
                    result={labResult}
                    onSaveResult={handleSaveLabResult}
                    onUpdateItemValue={handleUpdateLabItemValue}
                  />
                )}
              </div>
            )}

            {/* TAB: DRUG INTERACTIONS CHECKER */}
            {activeTab === 'drug_interactions' && (
              <DrugInteractionChecker
                onSaveResult={handleSaveInteractionResult}
                initialResult={interactionResult}
              />
            )}

            {/* TAB: PRESCRIPTION READER */}
            {activeTab === 'prescription' && (
              <PrescriptionReader
                onSaveResult={handleSavePrescriptionResult}
                initialResult={prescriptionResult}
              />
            )}

            {/* TAB 3: MEDICINE DIRECTORY */}
            {activeTab === 'medicine_directory' && (
              <MedicineDirectory onOpenMedicineDetail={(med) => setSelectedMedicineDetail(med)} />
            )}

            {/* TAB 4: LAB REFERENCE GUIDE */}
            {activeTab === 'lab_guide' && (
              <LabReferenceGuide />
            )}
          </>
        )}
      </main>

      {/* 3. Clean Footer (Visitor Log & Admin Entry Completely Hidden from Public) */}
      <footer className="bg-white border-t border-slate-200 py-6 text-center text-xs text-slate-500 no-print">
        <div className="max-w-7xl mx-auto px-4 flex flex-wrap items-center justify-between gap-4">
          <div onClick={handleSecretTap} className="select-none">
            <p className="font-semibold text-slate-700">
              تطبيق المساعد الطبي المنزلي • مبادرة إنسانية غير ربحية لخدمة المجتمع
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              تأسيس وإشراف: <span className="font-bold text-emerald-800">عمر الطابوني</span> • <span className="text-slate-700 font-semibold">سبها</span> (tabnet2020@gmail.com) • وفق معايير السلامة الدوائية وإدارة المخاطر.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* A4 Print Button */}
            <button
              onClick={() => window.print()}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors flex items-center gap-1.5 cursor-pointer font-medium shadow-2xs"
              title="طباعة التقرير الطبي A4"
            >
              <Printer className="w-3.5 h-3.5 text-slate-600" />
              <span>طباعة A4</span>
            </button>

            <button
              onClick={() => setIsChangelogOpen(true)}
              className="text-emerald-700 hover:text-emerald-900 hover:underline font-bold cursor-pointer font-mono flex items-center gap-1"
            >
              <GitCommit className="w-3.5 h-3.5" />
              <span>{APP_CURRENT_VERSION}</span>
            </button>

            <span className="text-slate-300">•</span>

            <button
              onClick={() => setIsDisclaimerOpen(true)}
              className="text-amber-800 hover:underline font-bold cursor-pointer"
            >
              إخلاء المسؤولية القانونية
            </button>
          </div>
        </div>
      </footer>

      {/* 4. Modals */}
      <DisclaimerModal
        isOpen={isDisclaimerOpen}
        onAccept={handleAcceptDisclaimer}
        onClose={() => setIsDisclaimerOpen(false)}
      />

      <ChangelogModal
        isOpen={isChangelogOpen}
        onClose={() => setIsChangelogOpen(false)}
      />

      {/* Hidden Admin Control Panel (Includes Hidden Visitor Log & Performance Monitor) */}
      <AdminDashboardModal
        isOpen={isAdminDashboardOpen}
        onClose={() => setIsAdminDashboardOpen(false)}
        onSettingsChanged={(settings) => {
          setMaintenanceBanner(
            settings.maintenanceMode
              ? settings.maintenanceMessageAr || 'التطبيق قيد التحديث السريع.'
              : null
          );
        }}
      />

      <ScanHistoryModal
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        items={savedHistory}
        onSelect={item => {
          if (item.type === 'medicine') {
            setMedicineResult(item.data as MedicineAnalysisResult);
            setActiveTab('medicine');
            setSelectedMedicineDetail(null);
          } else if (item.type === 'lab') {
            setLabResult(item.data as LabAnalysisResult);
            setActiveTab('lab');
            setSelectedMedicineDetail(null);
          } else if (item.type === 'interaction') {
            setInteractionResult(item.data as DrugInteractionResult);
            setActiveTab('drug_interactions');
            setSelectedMedicineDetail(null);
          } else if (item.type === 'prescription') {
            setPrescriptionResult(item.data as PrescriptionAnalysisResult);
            setActiveTab('prescription');
            setSelectedMedicineDetail(null);
          }
        }}
        onDelete={handleDeleteHistoryItem}
        onClearAll={handleClearHistory}
      />
    </div>
  );
}
