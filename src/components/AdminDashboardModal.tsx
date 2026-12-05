import React, { useState, useEffect, useCallback } from 'react';
import {
  Shield,
  X,
  Lock,
  Activity,
  Users,
  Zap,
  Trash2,
  RefreshCw,
  Download,
  Server,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Settings,
  FileText,
  Pill,
  FileSpreadsheet,
  Smartphone,
  Monitor,
  Tablet,
  Search
} from 'lucide-react';
import { VisitorLogEntry } from '../types';

interface ScanMetricLog {
  id: string;
  type: 'medicine' | 'lab' | 'prescription' | 'interaction' | 'barcode';
  label: string;
  durationMs: number;
  model: string;
  cached: boolean;
  success: boolean;
  error?: string;
  timestamp: string;
}

interface AdminSettings {
  cacheEnabled: boolean;
  fastModeEnabled: boolean;
  aiTimeoutMs: number;
  maintenanceMode: boolean;
  maintenanceMessageAr: string;
}

interface AdminOverviewData {
  startedAt: string;
  uptimeSec: number;
  memoryMB: number;
  hasGeminiKey: boolean;
  totalVisits: number;
  uniqueVisitors: number;
  onlineNow: number;
  totalScans: number;
  cacheSize: number;
  cacheHits: number;
  avgLatencyMs: number;
  errorCount: number;
  breakdown: {
    medicine: number;
    lab: number;
    prescription: number;
    interaction: number;
    barcode: number;
  };
  recentScans: ScanMetricLog[];
  recentVisitors: VisitorLogEntry[];
  settings: AdminSettings;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSettingsChanged?: (settings: AdminSettings) => void;
}

export const AdminDashboardModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onSettingsChanged,
}) => {
  const [adminKey, setAdminKey] = useState('');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'scans' | 'visitors' | 'settings'>('overview');
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [visitorSearch, setVisitorSearch] = useState('');
  const [maintDraft, setMaintDraft] = useState('');

  const fetchOverview = useCallback(async (keyToUse: string) => {
    setIsLoading(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { 'x-admin-key': keyToUse }
      });
      if (res.status === 401) {
        setIsAuthenticated(false);
        setAuthError('كلمة مرور لوحة التحكم غير صحيحة.');
        return false;
      }
      if (!res.ok) throw new Error('تعذر تحميل بيانات لوحة التحكم من الخادم.');
      const json: AdminOverviewData = await res.json();
      setData(json);
      setMaintDraft(json.settings.maintenanceMessageAr);
      setIsAuthenticated(true);
      return true;
    } catch (err: any) {
      setAuthError(err.message || 'خطأ في الاتصال بالخادم.');
      return false;
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setActionMsg(null);
      setAuthError(null);
    } else if (isAuthenticated && adminKey) {
      fetchOverview(adminKey);
    }
  }, [isOpen, isAuthenticated, adminKey, fetchOverview]);

  if (!isOpen) return null;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminKey.trim()) return;
    await fetchOverview(adminKey.trim());
  };

  const handleClearCache = async () => {
    try {
      const res = await fetch('/api/admin/clear-cache', {
        method: 'POST',
        headers: { 'x-admin-key': adminKey }
      });
      const json = await res.json();
      if (res.ok) {
        setActionMsg(`تم تفريغ ذاكرة التخزين المؤقت (${json.cleared} عملية) بنجاح.`);
        await fetchOverview(adminKey);
      }
    } catch {
      setActionMsg('فشل تفريغ الكاش.');
    }
  };

  const handleUpdateSettings = async (patch: Partial<AdminSettings>) => {
    if (!data) return;
    try {
      const nextSettings = { ...data.settings, ...patch };
      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': adminKey
        },
        body: JSON.stringify(nextSettings)
      });
      if (res.ok) {
        const json = await res.json();
        setActionMsg('تم حفظ وتطبيق إعدادات الخادم فوراً.');
        if (onSettingsChanged && json.settings) {
          onSettingsChanged(json.settings);
        }
        await fetchOverview(adminKey);
      }
    } catch {
      setActionMsg('تعذر تحديث الإعدادات.');
    }
  };

  const handleExportJson = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `medical-assistant-admin-report-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const formatUptime = (sec: number) => {
    const days = Math.floor(sec / 86400);
    const hrs = Math.floor((sec % 86400) / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    return days > 0 ? `${days}ي ${hrs}س ${mins}د` : `${hrs}س ${mins}د`;
  };

  const scanTypeArabic = (type: ScanMetricLog['type']) => {
    switch (type) {
      case 'medicine': return 'فحص دواء';
      case 'lab': return 'تحليل طبي';
      case 'prescription': return 'روشتة طبية';
      case 'interaction': return 'تعارض أدوية';
      case 'barcode': return 'باركود دواء';
      default: return type;
    }
  };

  const filteredVisitors = (data?.recentVisitors || []).filter((v) => {
    const q = visitorSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (v.ip || '').toLowerCase().includes(q) ||
      (v.device || '').toLowerCase().includes(q) ||
      (v.action || '').toLowerCase().includes(q) ||
      (v.details || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5" dir="rtl">
      <div className="bg-white w-full max-w-5xl max-h-[92vh] rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
        {/* Top Bar */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-900 px-5 py-4 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center">
              <Shield className="w-5 h-5 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black">لوحة تحكم التطبيق والمتابعة الشاملة</h2>
              <p className="text-[11px] text-slate-300">
                دخول سري مخفي عن الزوار • متابعة الأداء، الكاش، الزوار، وإعدادات الخادم
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            title="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Auth Screen or Dashboard */}
        {!isAuthenticated ? (
          <div className="p-8 sm:p-12 max-w-md mx-auto w-full text-center space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-700 flex items-center justify-center mx-auto border border-slate-200">
              <Lock className="w-7 h-7" />
            </div>
            <div>
              <h3 className="text-lg font-black text-slate-900">منطقة الإدارة المحمية</h3>
              <p className="text-xs text-slate-500 mt-1">
                أدخل كلمة مرور المشرف لفتح لوحة التحكم وسجل الزوار المخفي.
              </p>
            </div>

            <form onSubmit={handleLogin} className="space-y-3">
              <input
                type="password"
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
                placeholder="كلمة مرور المشرف..."
                className="w-full px-4 py-3 rounded-xl border border-slate-300 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 outline-none text-center font-bold text-sm"
                autoFocus
              />
              {authError && <p className="text-xs font-bold text-rose-600">{authError}</p>}
              <button
                type="submit"
                disabled={isLoading || !adminKey.trim()}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm transition-colors cursor-pointer flex items-center justify-center gap-2"
              >
                {isLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Shield className="w-4 h-4" />}
                <span>دخول للوحة التحكم</span>
              </button>
            </form>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto flex flex-col">
            {/* Sub-Navigation */}
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 bg-slate-200/70 p-1 rounded-xl overflow-x-auto max-w-full">
                {[
                  { id: 'overview', label: 'نظرة عامة', icon: Activity },
                  { id: 'scans', label: 'سرعة وأداء الفحص', icon: Zap },
                  { id: 'visitors', label: 'سجل الزوار المخفي', icon: Users },
                  { id: 'settings', label: 'إعدادات والتحكم', icon: Settings },
                ].map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id as any)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all whitespace-nowrap cursor-pointer ${
                        activeTab === tab.id
                          ? 'bg-white text-emerald-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => fetchOverview(adminKey)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                  <span>تحديث</span>
                </button>
                <button
                  onClick={handleExportJson}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تصدير التقرير</span>
                </button>
              </div>
            </div>

            {actionMsg && (
              <div className="mx-5 mt-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center justify-between">
                <span>{actionMsg}</span>
                <button onClick={() => setActionMsg(null)} className="cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {data && (
              <div className="p-5 space-y-5">
                {/* TAB 1: OVERVIEW */}
                {activeTab === 'overview' && (
                  <>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                        <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-indigo-600" />
                          الزيارات (الفريدين / الآن)
                        </span>
                        <p className="text-xl font-black text-slate-900 mt-1">
                          {data.totalVisits.toLocaleString('ar-EG')}
                        </p>
                        <p className="text-[11px] text-indigo-700 font-bold mt-0.5">
                          فريد: {data.uniqueVisitors} • نشط الآن: {data.onlineNow}
                        </p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                        <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-emerald-600" />
                          متوسط زمن الفحص (AI)
                        </span>
                        <p className="text-xl font-black text-emerald-700 mt-1">
                          {data.avgLatencyMs > 0 ? `${(data.avgLatencyMs / 1000).toFixed(1)} ثانية` : 'لا توجد بيانات بعد'}
                        </p>
                        <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                          الوضع السريع: {data.settings.fastModeEnabled ? 'مفعّل ⚡' : 'عادي'}
                        </p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                        <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                          <Zap className="w-3.5 h-3.5 text-amber-500" />
                          ضربات الكاش الفورية
                        </span>
                        <p className="text-xl font-black text-amber-600 mt-1">
                          {data.cacheHits}
                        </p>
                        <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                          محفوظ بالذاكرة: {data.cacheSize} صورة
                        </p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                        <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                          <Server className="w-3.5 h-3.5 text-teal-600" />
                          حالة الخادم ومفتاح AI
                        </span>
                        <p className="text-base font-black text-slate-900 mt-1">
                          {formatUptime(data.uptimeSec)} • {data.memoryMB} MB
                        </p>
                        <p className={`text-[11px] font-bold mt-0.5 ${data.hasGeminiKey ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {data.hasGeminiKey ? '✅ مفتاح Gemini متصل' : '⚠️ مفتاح Gemini غير مضبوط!'}
                        </p>
                      </div>
                    </div>

                    {/* Scans Breakdown */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                      <div className="p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/40">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-slate-600 font-bold">الأدوية</span>
                          <Pill className="w-4 h-4 text-emerald-600" />
                        </div>
                        <p className="text-xl font-black text-emerald-800 mt-1">{data.breakdown.medicine}</p>
                      </div>
                      <div className="p-3.5 rounded-2xl border border-teal-200 bg-teal-50/40">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-slate-600 font-bold">التحاليل</span>
                          <FileSpreadsheet className="w-4 h-4 text-teal-600" />
                        </div>
                        <p className="text-xl font-black text-teal-800 mt-1">{data.breakdown.lab}</p>
                      </div>
                      <div className="p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/40">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-slate-600 font-bold">الروشتات</span>
                          <FileText className="w-4 h-4 text-indigo-600" />
                        </div>
                        <p className="text-xl font-black text-indigo-800 mt-1">{data.breakdown.prescription}</p>
                      </div>
                      <div className="p-3.5 rounded-2xl border border-amber-200 bg-amber-50/40">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-slate-600 font-bold">التعارضات/باركود</span>
                          <Activity className="w-4 h-4 text-amber-600" />
                        </div>
                        <p className="text-xl font-black text-amber-800 mt-1">
                          {data.breakdown.interaction + data.breakdown.barcode}
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl border border-rose-200 bg-rose-50/40">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-slate-600 font-bold">أخطاء الجلسة</span>
                          <AlertTriangle className="w-4 h-4 text-rose-600" />
                        </div>
                        <p className="text-xl font-black text-rose-700 mt-1">{data.errorCount}</p>
                      </div>
                    </div>
                  </>
                )}

                {/* TAB 2: SCANS PERFORMANCE */}
                {activeTab === 'scans' && (
                  <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="p-3 font-bold">النوع</th>
                          <th className="p-3 font-bold">التفاصيل</th>
                          <th className="p-3 font-bold">الزمن</th>
                          <th className="p-3 font-bold">المصدر / النموذج</th>
                          <th className="p-3 font-bold">الحالة</th>
                          <th className="p-3 font-bold">الوقت</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.recentScans.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="p-6 text-center text-slate-400">
                              لا توجد عمليات فحص مسجلة منذ تشغيل الخادم الحالي.
                            </td>
                          </tr>
                        ) : (
                          data.recentScans.map((s) => (
                            <tr key={s.id} className="hover:bg-slate-50">
                              <td className="p-3 font-bold text-slate-800 whitespace-nowrap">{scanTypeArabic(s.type)}</td>
                              <td className="p-3 text-slate-600 max-w-[200px] truncate">{s.label || '—'}</td>
                              <td className="p-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                                {(s.durationMs / 1000).toFixed(2)}s
                              </td>
                              <td className="p-3 whitespace-nowrap">
                                {s.cached ? (
                                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">⚡ كاش فوري</span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[11px]">{s.model}</span>
                                )}
                              </td>
                              <td className="p-3 whitespace-nowrap">
                                {s.success ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                                    <CheckCircle2 className="w-3.5 h-3.5" /> ناجح
                                  </span>
                                ) : (
                                  <span className="text-rose-600 font-bold">{s.error || 'فشل'}</span>
                                )}
                              </td>
                              <td className="p-3 text-slate-500 font-mono whitespace-nowrap">
                                {new Date(s.timestamp).toLocaleTimeString('ar-LY')}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 3: HIDDEN VISITOR LOG */}
                {activeTab === 'visitors' && (
                  <div className="space-y-3">
                    <div className="relative max-w-sm">
                      <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                      <input
                        type="text"
                        value={visitorSearch}
                        onChange={(e) => setVisitorSearch(e.target.value)}
                        placeholder="بحث بالـ IP أو الجهاز أو النشاط..."
                        className="w-full pr-9 pl-3 py-2 text-xs rounded-xl border border-slate-300 focus:border-emerald-500 outline-none"
                      />
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="p-3 font-bold">الجهاز والمتصفح</th>
                            <th className="p-3 font-bold">IP</th>
                            <th className="p-3 font-bold">النشاط</th>
                            <th className="p-3 font-bold">التفاصيل</th>
                            <th className="p-3 font-bold">الوقت</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredVisitors.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="p-6 text-center text-slate-400">
                                لا توجد سجلات زوار مطابقة.
                              </td>
                            </tr>
                          ) : (
                            filteredVisitors.map((v) => (
                              <tr key={v.id} className="hover:bg-slate-50">
                                <td className="p-3 font-bold text-slate-800 whitespace-nowrap flex items-center gap-1.5">
                                  {v.device.includes('هاتف') ? (
                                    <Smartphone className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : v.device.includes('لوحي') ? (
                                    <Tablet className="w-3.5 h-3.5 text-indigo-600" />
                                  ) : (
                                    <Monitor className="w-3.5 h-3.5 text-slate-600" />
                                  )}
                                  <span>{v.device} ({v.browser})</span>
                                </td>
                                <td className="p-3 font-mono text-slate-700 whitespace-nowrap">{v.ip}</td>
                                <td className="p-3 font-bold text-emerald-800 whitespace-nowrap">{v.action}</td>
                                <td className="p-3 text-slate-600 max-w-[200px] truncate">{v.details || '—'}</td>
                                <td className="p-3 text-slate-500 font-mono whitespace-nowrap">
                                  {new Date(v.timestamp).toLocaleString('ar-LY')}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* TAB 4: SETTINGS & CONTROL */}
                {activeTab === 'settings' && (
                  <div className="space-y-4 max-w-2xl">
                    <div className="p-4 rounded-2xl border border-slate-200 flex items-center justify-between gap-4">
                      <div>
                        <h4 className="text-sm font-black text-slate-900">الوضع فائق السرعة (تقليص زمن التفكير في Gemini 2.5)</h4>
                        <p className="text-xs text-slate-500">يختصر زمن فحص الأدوية والتحاليل والروشتات إلى 2-5 ثوانٍ مع الحفاظ على الدقة المهيكلة.</p>
                      </div>
                      <button
                        onClick={() => handleUpdateSettings({ fastModeEnabled: !data.settings.fastModeEnabled })}
                        className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer shrink-0 ${
                          data.settings.fastModeEnabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {data.settings.fastModeEnabled ? 'مفعّل ⚡' : 'متوقف'}
                      </button>
                    </div>

                    <div className="p-4 rounded-2xl border border-slate-200 flex items-center justify-between gap-4">
                      <div>
                        <h4 className="text-sm font-black text-slate-900">التخزين المؤقت ببصمة الصورة (SHA-256 Cache)</h4>
                        <p className="text-xs text-slate-500">يعرض نتيجة أي صورة مفحوصة مسبقاً في أقل من 100 مللي ثانية.</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleUpdateSettings({ cacheEnabled: !data.settings.cacheEnabled })}
                          className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                            data.settings.cacheEnabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {data.settings.cacheEnabled ? 'مفعّل' : 'متوقف'}
                        </button>
                        <button
                          onClick={handleClearCache}
                          className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                          title="تفريغ الكاش الآن"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>تفريغ ({data.cacheSize})</span>
                        </button>
                      </div>
                    </div>

                    <div className="p-4 rounded-2xl border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                        <span>المهلة القصوى لكل محاولة ذكاء اصطناعي (Timeout):</span>
                        <span className="font-mono text-emerald-700">{data.settings.aiTimeoutMs / 1000} ثانية</span>
                      </div>
                      <input
                        type="range"
                        min={10000}
                        max={35000}
                        step={2000}
                        value={data.settings.aiTimeoutMs}
                        onChange={(e) => handleUpdateSettings({ aiTimeoutMs: Number(e.target.value) })}
                        className="w-full accent-emerald-600 cursor-pointer"
                      />
                    </div>

                    <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 space-y-3">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <h4 className="text-sm font-black text-amber-950">وضع الصيانة السريع (Maintenance Mode)</h4>
                          <p className="text-xs text-amber-800">يعرض تنبيهاً للزوار أثناء التحديثات دون إيقاف لوحة التحكم الخاصة بك.</p>
                        </div>
                        <button
                          onClick={() => handleUpdateSettings({ maintenanceMode: !data.settings.maintenanceMode })}
                          className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer shrink-0 ${
                            data.settings.maintenanceMode ? 'bg-amber-600 text-white' : 'bg-white border border-amber-300 text-amber-900'
                          }`}
                        >
                          {data.settings.maintenanceMode ? 'مفعّل حالياً' : 'إيقاف (عادي)'}
                        </button>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={maintDraft}
                          onChange={(e) => setMaintDraft(e.target.value)}
                          className="flex-1 px-3 py-2 text-xs rounded-xl border border-amber-300 bg-white outline-none"
                          placeholder="رسالة الصيانة للزوار..."
                        />
                        <button
                          onClick={() => handleUpdateSettings({ maintenanceMessageAr: maintDraft })}
                          className="px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold cursor-pointer"
                        >
                          حفظ النص
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
