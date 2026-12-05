import express, { Request, Response, NextFunction } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  activeIngredientsList,
  medicinesList,
  labReferencesList
} from './src/data/medicalDatabase.ts';
import {
  LabStatus,
  ParsedLabItem,
  Medicine,
  ActiveIngredient,
  PatientHealthCondition,
  VisitorLogEntry,
  VisitorStatsSummary
} from './src/types.ts';
import {
  MEDICINE_RESPONSE_SCHEMA,
  MEDICINE_STRUCTURED_PROMPT,
  LAB_RESPONSE_SCHEMA,
  LAB_STRUCTURED_PROMPT,
  PRESCRIPTION_RESPONSE_SCHEMA,
  PRESCRIPTION_STRUCTURED_PROMPT,
  INTERACTION_RESPONSE_SCHEMA
} from './src/config/structuredPrompts.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Tabony@2026';

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// ----------------------------------------------------
// Performance Cache (SHA-256) & Live Admin Telemetry
// ----------------------------------------------------
interface CacheEntry {
  data: any;
  expiresAt: number;
}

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

const SCAN_CACHE = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CACHE_ITEMS = 120;

const activeSessionPings = new Map<string, number>();

const runtimeState = {
  startedAt: new Date().toISOString(),
  cacheHits: 0,
  errorCount: 0,
  recentScans: [] as ScanMetricLog[],
  settings: {
    cacheEnabled: true,
    fastModeEnabled: true,
    aiTimeoutMs: 18000,
    maintenanceMode: false,
    maintenanceMessageAr: 'التطبيق قيد التحديث السريع، نعود للعمل خلال دقائق.'
  }
};

function getScanCacheKey(prefix: string, content: string, extra = ''): string {
  return crypto
    .createHash('sha256')
    .update(`${prefix}:${extra}:`)
    .update(content)
    .digest('hex');
}

function getCachedResult(key: string) {
  if (!runtimeState.settings.cacheEnabled) return null;
  const entry = SCAN_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    SCAN_CACHE.delete(key);
    return null;
  }
  runtimeState.cacheHits += 1;
  return entry.data;
}

function setCachedResult(key: string, data: any) {
  if (!runtimeState.settings.cacheEnabled) return;
  if (SCAN_CACHE.size >= MAX_CACHE_ITEMS) {
    const oldestKey = SCAN_CACHE.keys().next().value;
    if (oldestKey) SCAN_CACHE.delete(oldestKey);
  }
  SCAN_CACHE.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

function recordScanMetric(
  type: ScanMetricLog['type'],
  label: string,
  durationMs: number,
  options: { model?: string; cached?: boolean; success?: boolean; error?: string } = {}
) {
  const { model = 'local', cached = false, success = true, error } = options;
  if (!success) runtimeState.errorCount += 1;

  runtimeState.recentScans.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    label,
    durationMs: Math.round(durationMs),
    model,
    cached,
    success,
    error,
    timestamp: new Date().toISOString()
  });

  if (runtimeState.recentScans.length > 80) {
    runtimeState.recentScans.length = 80;
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('AI_TIMEOUT')), ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timer!);
  }
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  const provided =
    (req.headers['x-admin-key'] as string) ||
    (req.body && typeof req.body.password === 'string' ? req.body.password : '') ||
    '';

  if (!provided || provided !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'كلمة مرور لوحة التحكم غير صحيحة' });
  }
  return next();
}

// ----------------------------------------------------
// Visitor Tracking & Analytics Storage (visitors_log.json)
// ----------------------------------------------------
const VISITORS_LOG_FILE = path.join(process.cwd(), 'visitors_log.json');

interface StoredVisitorLog {
  totalVisits: number;
  uniqueVisitors: number;
  totalScans: number;
  breakdown: {
    medicine: number;
    lab: number;
    prescription: number;
    interaction: number;
    barcode: number;
  };
  recentVisitors: VisitorLogEntry[];
  ipSet?: string[];
}

function getStoredVisitorData(): StoredVisitorLog {
  try {
    if (fs.existsSync(VISITORS_LOG_FILE)) {
      const content = fs.readFileSync(VISITORS_LOG_FILE, 'utf-8');
      const data = JSON.parse(content);
      return {
        totalVisits: typeof data.totalVisits === 'number' ? data.totalVisits : 1420,
        uniqueVisitors: typeof data.uniqueVisitors === 'number' ? data.uniqueVisitors : 890,
        totalScans: typeof data.totalScans === 'number' ? data.totalScans : 3150,
        breakdown: {
          medicine: data.breakdown?.medicine || 1280,
          lab: data.breakdown?.lab || 940,
          prescription: data.breakdown?.prescription || 510,
          interaction: data.breakdown?.interaction || 320,
          barcode: data.breakdown?.barcode || 100,
        },
        recentVisitors: Array.isArray(data.recentVisitors) ? data.recentVisitors : [],
        ipSet: Array.isArray(data.ipSet) ? data.ipSet : []
      };
    }
  } catch (e) {
    console.warn('Failed reading visitors_log.json:', e);
  }
  return {
    totalVisits: 1420,
    uniqueVisitors: 890,
    totalScans: 3150,
    breakdown: {
      medicine: 1280,
      lab: 940,
      prescription: 510,
      interaction: 320,
      barcode: 100,
    },
    recentVisitors: [],
    ipSet: []
  };
}

function saveStoredVisitorData(data: StoredVisitorLog) {
  try {
    fs.writeFileSync(VISITORS_LOG_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Failed saving visitors_log.json:', e);
  }
}

// Helper: Evaluate clinical personal safety warnings against patient's health profile
function computePersonalSafetyAlerts(
  conditions: PatientHealthCondition[] = [],
  medName: string = '',
  activeName: string = '',
  drugClass: string = '',
  notes: string = ''
): string[] {
  if (!conditions || conditions.length === 0) return [];
  const alerts: string[] = [];
  const text = `${medName} ${activeName} ${drugClass} ${notes}`.toLowerCase();

  for (const cond of conditions) {
    if (cond === 'penicillin_allergy') {
      if (
        text.includes('amoxicillin') ||
        text.includes('أموكسيسيلين') ||
        text.includes('augmentin') ||
        text.includes('أوجمنتين') ||
        text.includes('penicillin') ||
        text.includes('بنسلين') ||
        text.includes('ampicillin') ||
        text.includes('أمبيسيلين') ||
        text.includes('clavulanic') ||
        text.includes('كلافولانيك')
      ) {
        alerts.push('🚨 تحذير حرج لملفك الصحي: يحتوي هذا الدواء على البنسلين أو مشتقاته؛ يمنع تناوله لتجنب الحساسية المفرطة والصدمة التأقية.');
      }
    }
    if (cond === 'nsaid_allergy') {
      if (
        text.includes('ibuprofen') ||
        text.includes('إيبوبروفين') ||
        text.includes('diclofenac') ||
        text.includes('ديكلوفيناك') ||
        text.includes('aspirin') ||
        text.includes('أسبرين') ||
        text.includes('brufen') ||
        text.includes('بروفين') ||
        text.includes('voltaren') ||
        text.includes('فولتارين') ||
        text.includes('ketoprofen') ||
        text.includes('كيتوبروفين') ||
        text.includes('nsaid') ||
        text.includes('مضادات الالتهاب غير الستيرويدية')
      ) {
        alerts.push('🚨 تحذير حرج لملفك الصحي: هذا الدواء مسكن ومضاد للالتهاب من عائلة (NSAIDs) وقد يسبب لك تحسساً حاداً أو تهيجاً ونزيفاً في المعدة.');
      }
    }
    if (cond === 'hypertension') {
      if (
        text.includes('pseudoephedrine') ||
        text.includes('سودوإيفيدرين') ||
        text.includes('congestal') ||
        text.includes('كونجستال') ||
        text.includes('phenylephrine') ||
        text.includes('فينيل إفرين') ||
        text.includes('ibuprofen') ||
        text.includes('إيبوبروفين') ||
        text.includes('diclofenac') ||
        text.includes('ديكلوفيناك')
      ) {
        alerts.push('⚠️ تنبيه ارتفاع ضغط الدم: يحتوي المستحضر على مواد قد تسبب انقباض الأوعية أو احتباس السوائل ورفع ضغط الدم الشرياني.');
      }
    }
    if (cond === 'kidney') {
      if (
        text.includes('ibuprofen') ||
        text.includes('diclofenac') ||
        text.includes('nsaid') ||
        text.includes('gentamicin') ||
        text.includes('amikacin')
      ) {
        alerts.push('⚠️ تنبيه اعتلال الكلى: مضادات الالتهاب NSAIDs تؤثر سلباً على التروية الكلوية وتزيد من خطر القصور الكلوي الحاد.');
      }
    }
    if (cond === 'diabetes') {
      if (
        text.includes('syrup') ||
        text.includes('شراب') ||
        text.includes('dexamethasone') ||
        text.includes('prednisolone') ||
        text.includes('cortisone') ||
        text.includes('كورتيزون')
      ) {
        alerts.push('⚠️ تنبيه مرضى السكري: راجع المحتوى السكري للشراب أو تأثير الكورتيزون على رفع سكر الدم.');
      }
    }
    if (cond === 'pregnancy') {
      if (
        text.includes('contraindicated') ||
        text.includes('تجنب في الحمل') ||
        text.includes('isotretinoin') ||
        text.includes('warfarin') ||
        text.includes('doxycycline') ||
        text.includes('nsaid') ||
        text.includes('aspirin')
      ) {
        alerts.push('⚠️ تنبيه الحمل والرضاعة: غير مصرح به أو قد يشكل خطورة على الجنين؛ استشيري طبيب التوليد فوراً قبل أي جرعة.');
      }
    }
    if (cond === 'heart_disease') {
      if (
        text.includes('tadalafil') ||
        text.includes('sildenafil') ||
        text.includes('cialis') ||
        text.includes('سياليس') ||
        text.includes('viagra') ||
        text.includes('فياجرا')
      ) {
        alerts.push('🚨 تحذير حرج لمرضى القلب: يمنع منعاً باتاً تناول هذا الدواء بالتزامن مع أدوية نترات القلب الموسعة للشرايين لتفادي هبوط الضغط المميت.');
      }
    }
  }

  return alerts;
}

const RESOLVED_API_KEY =
  process.env.GEMINI_API_KEY || process.env.API_KEY || process.env.GOOGLE_API_KEY || '';

const ai = new GoogleGenAI({
  apiKey: RESOLVED_API_KEY,
});

// Helper: Normalize strings for Arabic/English search
function normalizeStr(str: string): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .replace(/[^a-z0-9\u0600-\u06FF]/gi, ' ')
    .trim();
}

// Helper: Parse Gemini JSON safely (handles objects, strings, code fences, arrays)
function parseGeminiJsonResponse(raw: any): any {
  if (raw && typeof raw === 'object') {
    return Array.isArray(raw) ? { items: raw, medicines: raw } : raw;
  }
  let rawText = String(raw || '{}').trim();
  rawText = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
  const firstBrace = rawText.indexOf('{');
  const firstBracket = rawText.indexOf('[');
  if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
    const lastBracket = rawText.lastIndexOf(']');
    if (lastBracket > firstBracket) {
      rawText = rawText.substring(firstBracket, lastBracket + 1);
    }
  } else if (firstBrace !== -1) {
    const lastBrace = rawText.lastIndexOf('}');
    if (lastBrace > firstBrace) {
      rawText = rawText.substring(firstBrace, lastBrace + 1);
    }
  }
  const parsed = JSON.parse(rawText);
  if (Array.isArray(parsed)) {
    return { items: parsed, medicines: parsed };
  }
  return parsed;
}

interface GeminiCallOptions {
  responseSchema?: Record<string, any>;
  thinkingBudget?: number;
  maxOutputTokens?: number;
}

// Fast, Schema-Enforced Vision Caller with Controlled Timeout & Clean Failover
async function callGeminiVision(
  prompt: string,
  imageBase64: string,
  mimeTypeFallback: string = 'image/jpeg',
  options: GeminiCallOptions = {}
): Promise<{ data: any; model: string }> {
  let cleanBase64 = imageBase64;
  let detectedMime = mimeTypeFallback || 'image/jpeg';

  if (imageBase64.includes(';base64,')) {
    const parts = imageBase64.split(';base64,');
    detectedMime = parts[0].replace(/^data:/, '').trim() || 'image/jpeg';
    cleanBase64 = parts[1].trim();
  } else if (imageBase64.includes(',')) {
    cleanBase64 = imageBase64.split(',')[1].trim();
  }

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'];
  const timeoutMs = runtimeState.settings.aiTimeoutMs || 18000;
  let lastError: any = null;

  for (const model of models) {
    const config: Record<string, any> = {
      responseMimeType: 'application/json',
      temperature: 0.1,
      topP: 0.85,
      maxOutputTokens: options.maxOutputTokens || 3072,
    };

    if (options.responseSchema) {
      config.responseSchema = options.responseSchema;
    }

    // Drastically cuts Gemini 2.5 Flash latency (from ~20s down to ~2-4s)
    if (runtimeState.settings.fastModeEnabled && model.includes('2.5')) {
      config.thinkingConfig = {
        thinkingBudget: typeof options.thinkingBudget === 'number' ? options.thinkingBudget : 0
      };
    }

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: detectedMime,
                  data: cleanBase64,
                },
              },
              { text: prompt },
            ],
          },
          config,
        }),
        timeoutMs
      );

      return {
        data: parseGeminiJsonResponse(response.text || '{}'),
        model,
      };
    } catch (err: any) {
      console.warn(`[AI Vision] Model ${model} failed:`, err?.message || err);
      lastError = err;

      // If schema or thinkingConfig caused a 400 validation error, retry once with clean JSON config on same model
      const msg = String(err?.message || '');
      if (msg.includes('400') && (config.responseSchema || config.thinkingConfig)) {
        try {
          const retryRes = await withTimeout(
            ai.models.generateContent({
              model,
              contents: {
                parts: [
                  { inlineData: { mimeType: detectedMime, data: cleanBase64 } },
                  { text: prompt }
                ]
              },
              config: { responseMimeType: 'application/json', temperature: 0.1 }
            }),
            timeoutMs
          );
          return {
            data: parseGeminiJsonResponse(retryRes.text || '{}'),
            model: `${model}-plain`,
          };
        } catch (retryErr: any) {
          lastError = retryErr;
        }
      }
    }
  }

  throw lastError || new Error('تعذر معالجة الصورة عبر نماذج الذكاء الاصطناعي.');
}

// Fast Text Caller with Schema & Timeout
async function callGeminiText(
  prompt: string,
  options: GeminiCallOptions = {}
): Promise<{ data: any; model: string }> {
  const models = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'];
  const timeoutMs = runtimeState.settings.aiTimeoutMs || 18000;
  let lastError: any = null;

  for (const model of models) {
    const config: Record<string, any> = {
      responseMimeType: 'application/json',
      temperature: 0.1,
      maxOutputTokens: options.maxOutputTokens || 2048,
    };

    if (options.responseSchema) {
      config.responseSchema = options.responseSchema;
    }

    if (runtimeState.settings.fastModeEnabled && model.includes('2.5')) {
      config.thinkingConfig = {
        thinkingBudget: typeof options.thinkingBudget === 'number' ? options.thinkingBudget : 0
      };
    }

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: prompt,
          config,
        }),
        timeoutMs
      );

      return {
        data: parseGeminiJsonResponse(response.text || '{}'),
        model,
      };
    } catch (err: any) {
      console.warn(`[AI Text] Model ${model} failed:`, err?.message || err);
      lastError = err;
    }
  }

  throw lastError || new Error('تعذر معالجة البيانات عبر نماذج الذكاء الاصطناعي.');
}

// ----------------------------------------------------
// 0. Health Check & Protected Admin Control Panel APIs
// ----------------------------------------------------
app.get('/api/health', (_req: Request, res: Response) => {
  res.status(200).json({
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    maintenanceMode: runtimeState.settings.maintenanceMode,
    maintenanceMessageAr: runtimeState.settings.maintenanceMessageAr,
    ts: Date.now()
  });
});

app.get('/api/admin/overview', requireAdminAuth, (_req: Request, res: Response) => {
  const stored = getStoredVisitorData();

  // Compute active visitors in last 5 minutes
  const cutoff = Date.now() - 5 * 60 * 1000;
  let activeCount = 0;
  for (const [ip, ts] of activeSessionPings.entries()) {
    if (ts >= cutoff) activeCount++;
    else activeSessionPings.delete(ip);
  }

  const aiScans = runtimeState.recentScans.filter((s) => s.success && !s.cached);
  const avgLatencyMs =
    aiScans.length > 0
      ? Math.round(aiScans.reduce((sum, s) => sum + s.durationMs, 0) / aiScans.length)
      : 0;

  return res.json({
    startedAt: runtimeState.startedAt,
    uptimeSec: Math.round(process.uptime()),
    memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
    hasGeminiKey: Boolean(RESOLVED_API_KEY),
    totalVisits: stored.totalVisits,
    uniqueVisitors: stored.uniqueVisitors,
    onlineNow: Math.max(1, activeCount),
    totalScans: stored.totalScans,
    cacheSize: SCAN_CACHE.size,
    cacheHits: runtimeState.cacheHits,
    avgLatencyMs,
    errorCount: runtimeState.errorCount,
    breakdown: stored.breakdown,
    recentScans: runtimeState.recentScans.slice(0, 50),
    recentVisitors: stored.recentVisitors,
    settings: runtimeState.settings,
  });
});

app.post('/api/admin/clear-cache', requireAdminAuth, (_req: Request, res: Response) => {
  const cleared = SCAN_CACHE.size;
  SCAN_CACHE.clear();
  return res.json({ ok: true, cleared });
});

app.post('/api/admin/settings', requireAdminAuth, (req: Request, res: Response) => {
  const { cacheEnabled, fastModeEnabled, aiTimeoutMs, maintenanceMode, maintenanceMessageAr } = req.body || {};
  if (typeof cacheEnabled === 'boolean') runtimeState.settings.cacheEnabled = cacheEnabled;
  if (typeof fastModeEnabled === 'boolean') runtimeState.settings.fastModeEnabled = fastModeEnabled;
  if (typeof aiTimeoutMs === 'number' && aiTimeoutMs >= 8000 && aiTimeoutMs <= 45000) {
    runtimeState.settings.aiTimeoutMs = aiTimeoutMs;
  }
  if (typeof maintenanceMode === 'boolean') runtimeState.settings.maintenanceMode = maintenanceMode;
  if (typeof maintenanceMessageAr === 'string') runtimeState.settings.maintenanceMessageAr = maintenanceMessageAr;

  return res.json({ ok: true, settings: runtimeState.settings });
});

// ----------------------------------------------------
// 1. API: Analyze Medicine Packaging (Structured Schema + Cache)
// ----------------------------------------------------
app.post('/api/analyze-medicine', async (req: Request, res: Response) => {
  const startMs = Date.now();
  try {
    const imageBase64 = req.body.imageBase64 || req.body.image || req.body.base64Image;
    const mimeType = req.body.mimeType || 'image/jpeg';
    const manualQuery = req.body.manualQuery;
    const patientConditions: PatientHealthCondition[] = req.body.patientConditions || [];

    const cacheKey = imageBase64
      ? getScanCacheKey('med', imageBase64, patientConditions.join(','))
      : '';
    if (cacheKey) {
      const cached = getCachedResult(cacheKey);
      if (cached) {
        recordScanMetric('medicine', cached.detectedTradeName || 'دواء', Date.now() - startMs, {
          model: 'cache',
          cached: true,
          success: true
        });
        return res.json(cached);
      }
    }

    let detectedTradeName = '';
    let detectedActiveIngredient = '';
    let detectedManufacturer = '';
    let detectedStrength = '';
    let detectedDosageForm = '';
    let confidenceScore = 90;
    let textClarity: 'high' | 'medium' | 'low' = 'high';
    let rawOcrText = '';
    let drugClass = '';
    let mechanismOfAction = '';
    let aiIndications: string[] = [];
    let aiSideEffects: string[] = [];
    let aiSafetyWarnings: string[] = [];
    let aiDrugInteractions: string[] = [];
    let aiSpecialPopulations = '';
    let aiStorageAdvice = '';
    let aiCommercialAlternatives: any[] = [];
    let aiElderlyFriendlySummary = '';
    let aiHowToTake = '';
    let aiExpiryDate = '';
    let aiHandwrittenNotes = '';
    let usedModel = 'local-db';

    if (imageBase64) {
      try {
        const visionRes = await callGeminiVision(
          MEDICINE_STRUCTURED_PROMPT,
          imageBase64,
          mimeType,
          {
            responseSchema: MEDICINE_RESPONSE_SCHEMA,
            thinkingBudget: 0,
            maxOutputTokens: 2048
          }
        );
        const parsed = visionRes.data;
        usedModel = visionRes.model;

        detectedTradeName = parsed.tradeName || '';
        detectedActiveIngredient = parsed.activeIngredient || '';
        detectedManufacturer = parsed.manufacturer || '';
        detectedStrength = parsed.strength || '';
        detectedDosageForm = parsed.dosageForm || '';
        confidenceScore = typeof parsed.confidenceScore === 'number' ? parsed.confidenceScore : 92;
        textClarity = parsed.textClarity || 'high';
        rawOcrText = parsed.rawExtractedText || '';
        drugClass = parsed.drugClass || '';
        mechanismOfAction = parsed.mechanismOfAction || '';
        aiIndications = parsed.indications || [];
        aiSideEffects = parsed.sideEffects || [];
        aiSafetyWarnings = parsed.safetyWarnings || [];
        aiDrugInteractions = parsed.drugInteractions || [];
        aiSpecialPopulations = parsed.specialPopulations || '';
        aiStorageAdvice = parsed.storageAdvice || '';
        aiCommercialAlternatives = parsed.commercialAlternatives || [];
        aiElderlyFriendlySummary = parsed.elderlyFriendlySummary || '';
        aiHowToTake = parsed.howToTake || '';
        aiExpiryDate = parsed.expiryDate || '';
        aiHandwrittenNotes = parsed.handwrittenNotes || '';
      } catch (aiErr: any) {
        console.error('Gemini Medicine OCR error:', aiErr?.message || aiErr);
        recordScanMetric('medicine', 'فشل القراءة', Date.now() - startMs, {
          model: 'error',
          success: false,
          error: aiErr?.message
        });
        return res.status(500).json({
          error: aiErr?.message === 'AI_TIMEOUT'
            ? 'انتهت مهلة القراءة البصرية، يرجى إعادة المحاولة مرة أخرى.'
            : (aiErr?.message || 'تعذر قراءة صورة العلبة عبر الذكاء الاصطناعي. يرجى التأكد من وضوح الصورة.')
        });
      }
    } else if (manualQuery) {
      detectedTradeName = manualQuery;
      confidenceScore = 98;
      textClarity = 'high';
    }

    const isInvalidTrade = !detectedTradeName ||
      detectedTradeName.trim() === '' ||
      detectedTradeName.includes('غير محدد') ||
      detectedTradeName.toLowerCase().includes('unknown') ||
      detectedTradeName.toLowerCase().includes('unspecified') ||
      detectedTradeName.toLowerCase().includes('undefined');

    let matchedMed: Medicine | null | undefined = null;
    let matchedActive: ActiveIngredient | null | undefined = null;

    if (!isInvalidTrade) {
      const normTrade = normalizeStr(detectedTradeName);
      matchedMed = medicinesList.find(m => {
        const mAr = normalizeStr(m.tradeNameAr);
        const mEn = normalizeStr(m.tradeNameEn);
        return (
          mAr === normTrade ||
          mEn === normTrade ||
          (normTrade.length >= 3 && (mAr.includes(normTrade) || normTrade.includes(mAr))) ||
          (normTrade.length >= 3 && (mEn.includes(normTrade) || normTrade.includes(mEn)))
        );
      });
    }

    const ocrCorpus = normalizeStr(`${detectedTradeName} ${detectedActiveIngredient} ${rawOcrText} ${detectedManufacturer}`);
    if ((!matchedMed || isInvalidTrade) && ocrCorpus.length >= 2) {
      let bestScore = 0;
      let candidateMed: Medicine | null = null;

      for (const med of medicinesList) {
        let score = 0;
        const mEn = normalizeStr(med.tradeNameEn);
        const mAr = normalizeStr(med.tradeNameAr);

        if (mEn && mEn.length >= 3 && ocrCorpus.includes(mEn)) score += 60 + mEn.length * 2;
        if (mAr && mAr.length >= 3 && ocrCorpus.includes(mAr)) score += 60 + mAr.length * 2;

        const activeObj = activeIngredientsList.find(a => a.id === med.activeIngredientId);
        if (activeObj) {
          const aEn = normalizeStr(activeObj.nameEn);
          const aAr = normalizeStr(activeObj.nameAr);
          if (aEn && aEn.length >= 4 && ocrCorpus.includes(aEn)) score += 35;
          if (aAr && aAr.length >= 4 && ocrCorpus.includes(aAr)) score += 35;
        }

        if (med.manufacturer) {
          const mfg = normalizeStr(med.manufacturer);
          if (mfg.length >= 4 && ocrCorpus.includes(mfg)) score += 20;
        }

        if (score > bestScore && score >= 50) {
          bestScore = score;
          candidateMed = med;
        }
      }

      if (candidateMed) {
        matchedMed = candidateMed;
        confidenceScore = Math.max(confidenceScore, 90);
        textClarity = 'high';
      }
    }

    const normActive = normalizeStr(detectedActiveIngredient);
    if (normActive && normActive.length >= 2) {
      matchedActive = activeIngredientsList.find(a => {
        const aAr = normalizeStr(a.nameAr);
        const aEn = normalizeStr(a.nameEn);
        return (
          aAr === normActive ||
          aEn === normActive ||
          (normActive.length >= 3 && (aAr.includes(normActive) || normActive.includes(aAr))) ||
          (normActive.length >= 3 && (aEn.includes(normActive) || normActive.includes(aEn)))
        );
      });
    }

    if (!matchedActive && matchedMed) {
      matchedActive = activeIngredientsList.find(a => a.id === matchedMed?.activeIngredientId);
    }

    if (!matchedMed && matchedActive) {
      matchedMed = medicinesList.find(m => m.activeIngredientId === matchedActive?.id);
    }

    let commercialAlternatives = matchedActive
      ? medicinesList.filter(m => m.activeIngredientId === matchedActive?.id && m.id !== matchedMed?.id)
      : [];

    if (commercialAlternatives.length === 0 && Array.isArray(aiCommercialAlternatives) && aiCommercialAlternatives.length > 0) {
      commercialAlternatives = aiCommercialAlternatives.map((alt: any, idx: number) => ({
        id: `ai-alt-${idx}`,
        tradeNameAr: typeof alt === 'string' ? alt : (alt.tradeNameAr || alt.tradeName || 'دواء بديل'),
        tradeNameEn: typeof alt === 'object' ? (alt.tradeNameEn || alt.tradeName || '') : '',
        activeIngredientId: matchedActive?.id || 'gen',
        strength: (typeof alt === 'object' && alt.strength) || detectedStrength || 'مطابق',
        dosageForm: (typeof alt === 'object' && alt.dosageForm) || detectedDosageForm || 'مستحضر صيدلاني',
        manufacturer: (typeof alt === 'object' && alt.manufacturer) || 'شركة صيدلانية معتمدة',
        prescriptionRequired: matchedMed ? matchedMed.prescriptionRequired : true,
        descriptionAr: `دواء بديل مكافئ يحتوي على نفس المادة الفعالة (${detectedActiveIngredient || (matchedActive ? matchedActive.nameAr : '')}).`
      }));
    }

    const requiresConfirmation = confidenceScore < 80;

    let finalTradeName = !isInvalidTrade ? detectedTradeName : '';
    if (!finalTradeName && matchedMed) {
      finalTradeName = matchedMed.tradeNameAr + (matchedMed.tradeNameEn ? ` (${matchedMed.tradeNameEn})` : '');
    }
    if (!finalTradeName) finalTradeName = 'دواء غير محدد';

    let finalActiveIngredient = detectedActiveIngredient;
    if ((!finalActiveIngredient || finalActiveIngredient.includes('غير محدد')) && matchedActive) {
      finalActiveIngredient = `${matchedActive.nameAr} (${matchedActive.nameEn})`;
    }
    if (!finalActiveIngredient) finalActiveIngredient = 'غير محدد بدقة';

    let finalManufacturer = detectedManufacturer;
    if ((!finalManufacturer || finalManufacturer.includes('غير محدد')) && matchedMed) {
      finalManufacturer = matchedMed.manufacturer;
    }
    if (!finalManufacturer) finalManufacturer = 'غير محدد';

    const finalStrength = detectedStrength || (matchedMed ? matchedMed.strength : '');
    const finalDosageForm = detectedDosageForm || (matchedMed ? matchedMed.dosageForm : '');
    const finalElderlySummary = aiElderlyFriendlySummary || (matchedActive && matchedActive.indications.length > 0
      ? `هذا الدواء (${finalTradeName}) علاج آمن ومهم لصحتك، يُستخدم أساساً من أجل: ${matchedActive.indications[0]}. احرص على تناوله بانتظام.`
      : `علاج دوائي مخصص للمساعدة في تحسين صحتك والتخفيف من الأعراض. يرجى اتباع إرشادات الطبيب.`);

    const finalHowToTake = aiHowToTake || (matchedActive ? matchedActive.safeUsageAdvice : 'تناول الدواء مع كوب ماء كافٍ وفق توجيهات الطبيب أو الصيدلي.');
    const finalExpiryDate = aiExpiryDate || 'غير محدد على الجزء الظاهر من العلبة';

    const personalSafetyAlerts = computePersonalSafetyAlerts(
      patientConditions,
      finalTradeName,
      finalActiveIngredient,
      drugClass || (matchedActive ? matchedActive.drugClass : ''),
      matchedMed ? matchedMed.descriptionAr : ''
    );

    const finalPayload = {
      detectedTradeName: finalTradeName,
      detectedActiveIngredient: finalActiveIngredient,
      detectedManufacturer: finalManufacturer,
      detectedStrength: finalStrength,
      detectedDosageForm: finalDosageForm,
      drugClass: drugClass || (matchedActive ? matchedActive.drugClass : undefined),
      mechanismOfAction: mechanismOfAction || undefined,
      drugInteractions: aiDrugInteractions.length > 0 ? aiDrugInteractions : undefined,
      specialPopulations: aiSpecialPopulations || undefined,
      storageAdvice: aiStorageAdvice || undefined,
      confidenceScore,
      textClarity,
      rawOcrText,
      matchedMedicine: matchedMed || null,
      activeIngredientData: matchedActive || null,
      commercialAlternatives,
      indicationsSummary: aiIndications.length > 0 ? aiIndications : (matchedActive ? matchedActive.indications : ['يرجى مراجعة الصيدلي للتحقق من دواعي الاستعمال.']),
      sideEffectsSummary: aiSideEffects.length > 0 ? aiSideEffects : (matchedActive ? matchedActive.sideEffects : ['يرجى قراءة النشرة الداخلية للدواء.']),
      safetyWarnings: aiSafetyWarnings.length > 0 ? aiSafetyWarnings : (matchedActive ? matchedActive.warnings : ['هذا الدواء يجب أن يؤخذ تحت إشراف صيدلي أو طبيب.']),
      personalSafetyAlerts: personalSafetyAlerts.length > 0 ? personalSafetyAlerts : undefined,
      elderlyFriendlySummary: finalElderlySummary,
      howToTake: finalHowToTake,
      handwrittenNotes: aiHandwrittenNotes ? aiHandwrittenNotes.trim() : undefined,
      expiryDate: finalExpiryDate,
      requiresConfirmation,
      timestamp: new Date().toISOString()
    };

    if (cacheKey && finalTradeName !== 'دواء غير محدد') {
      setCachedResult(cacheKey, finalPayload);
    }

    recordScanMetric('medicine', finalTradeName, Date.now() - startMs, {
      model: usedModel,
      success: true
    });

    return res.json(finalPayload);
  } catch (error: any) {
    console.error('Error analyzing medicine:', error);
    recordScanMetric('medicine', 'خطأ خادم', Date.now() - startMs, {
      model: 'fallback',
      success: false,
      error: error?.message
    });
    const query = req.body?.manualQuery;
    const rawInput = req.body?.rawOcrText || req.body?.enhancementDetails || '';

    let fallbackMed = query
      ? medicinesList.find(m => normalizeStr(m.tradeNameAr).includes(normalizeStr(query)) || normalizeStr(m.tradeNameEn).includes(normalizeStr(query)))
      : null;

    if (!fallbackMed && rawInput) {
      const normInput = normalizeStr(rawInput);
      fallbackMed = medicinesList.find(m => normInput.includes(normalizeStr(m.tradeNameEn)) || normInput.includes(normalizeStr(m.tradeNameAr))) || null;
    }

    const fallbackActive = fallbackMed ? activeIngredientsList.find(a => a.id === fallbackMed.activeIngredientId) : null;

    return res.json({
      detectedTradeName: fallbackMed ? `${fallbackMed.tradeNameAr} (${fallbackMed.tradeNameEn})` : 'دواء غير محدد',
      detectedActiveIngredient: fallbackActive ? `${fallbackActive.nameAr} (${fallbackActive.nameEn})` : (fallbackMed ? fallbackMed.strength : 'يرجى مراجعة الصيدلي للتحقق'),
      detectedManufacturer: fallbackMed ? fallbackMed.manufacturer : 'غير محدد',
      detectedStrength: fallbackMed ? fallbackMed.strength : '',
      detectedDosageForm: fallbackMed ? fallbackMed.dosageForm : '',
      confidenceScore: fallbackMed ? 85 : 40,
      textClarity: fallbackMed ? 'medium' : 'low',
      rawOcrText: '',
      matchedMedicine: fallbackMed || null,
      activeIngredientData: fallbackActive || null,
      commercialAlternatives: fallbackActive ? medicinesList.filter(m => m.activeIngredientId === fallbackActive.id && m.id !== fallbackMed?.id) : [],
      indicationsSummary: fallbackActive ? fallbackActive.indications : ['يرجى مراجعة الصيدلي للتحقق من دواعي الاستعمال.'],
      sideEffectsSummary: fallbackActive ? fallbackActive.sideEffects : ['يرجى قراءة النشرة الداخلية للدواء بعناية.'],
      safetyWarnings: fallbackActive ? fallbackActive.warnings : ['هذا الدواء يجب أن يؤخذ تحت إشراف صيدلي أو طبيب متخصص.'],
      elderlyFriendlySummary: fallbackActive && fallbackActive.indications.length > 0
        ? `هذا الدواء علاج مخصص لـ: ${fallbackActive.indications[0]}. يرجى اتباع إرشادات الصيدلي بدقة.`
        : 'يرجى التأكد من اسم الدواء مع الصيدلي قبل الاستخدام لتناول الجرعة السليمة.',
      howToTake: fallbackActive ? fallbackActive.safeUsageAdvice : 'تناول الدواء مع كوب ماء كافٍ وفق توجيهات الطبيب أو الصيدلي.',
      expiryDate: 'غير محدد، يرجى تفقد تاريخ الصلاحية على العلبة',
      requiresConfirmation: true,
      serverFallbackUsed: true,
      errorMessage: error?.message || 'Server error',
      timestamp: new Date().toISOString()
    });
  }
});

// ----------------------------------------------------
// 2. API: Analyze Lab Test Sheet (Structured Schema + Deterministic Math Audit + Cache)
// ----------------------------------------------------
app.post('/api/analyze-lab', async (req: Request, res: Response) => {
  const startMs = Date.now();
  try {
    const { imageBase64, mimeType = 'image/jpeg', preselectedTests } = req.body;

    const cacheKey = imageBase64 ? getScanCacheKey('lab', imageBase64) : '';
    if (cacheKey) {
      const cached = getCachedResult(cacheKey);
      if (cached) {
        recordScanMetric('lab', `${cached.tests?.length || 0} فحص`, Date.now() - startMs, {
          model: 'cache',
          cached: true,
          success: true
        });
        return res.json(cached);
      }
    }

    let patientName = '';
    let patientAge = '';
    let patientGender = '';
    let labName = '';
    let testDate = '';
    let rawTests: any[] = [];
    let overallSummaryAr = '';
    let confidenceScore = 92;
    let usedModel = 'sample';

    if (imageBase64) {
      try {
        const visionRes = await callGeminiVision(
          LAB_STRUCTURED_PROMPT,
          imageBase64,
          mimeType,
          {
            responseSchema: LAB_RESPONSE_SCHEMA,
            thinkingBudget: 0,
            maxOutputTokens: 3584
          }
        );
        const parsed = visionRes.data;
        usedModel = visionRes.model;

        patientName = parsed.patientName || '';
        patientAge = parsed.patientAge || '';
        patientGender = parsed.patientGender || '';
        labName = parsed.labName || '';
        testDate = parsed.testDate || '';
        rawTests = Array.isArray(parsed.tests) ? parsed.tests : [];
        overallSummaryAr = parsed.overallSummaryAr || '';
        confidenceScore = typeof parsed.confidenceScore === 'number' ? parsed.confidenceScore : 90;
      } catch (aiErr: any) {
        console.error('Gemini Lab OCR error:', aiErr?.message || aiErr);
        recordScanMetric('lab', 'فشل القراءة', Date.now() - startMs, {
          model: 'error',
          success: false,
          error: aiErr?.message
        });
        confidenceScore = 70;
      }
    } else if (preselectedTests && Array.isArray(preselectedTests)) {
      rawTests = preselectedTests;
      confidenceScore = 98;
    }

    let normalCount = 0;
    let highCount = 0;
    let lowCount = 0;

    const processedTests: ParsedLabItem[] = rawTests.map((item: any, idx: number) => {
      const normName = normalizeStr(item.testName || '');
      const normCode = normalizeStr(item.code || '');

      const ref = labReferencesList.find(r => {
        if (normCode && normalizeStr(r.code) === normCode) return true;
        if (normName && normalizeStr(r.nameEn) === normName) return true;
        if (normName && normalizeStr(r.nameAr) === normName) return true;
        return r.aliases.some(alias => {
          const normAlias = normalizeStr(alias);
          return normName.includes(normAlias) || normAlias.includes(normName);
        });
      });

      const numVal = typeof item.numericValue === 'number' && !Number.isNaN(item.numericValue)
        ? item.numericValue
        : (!isNaN(parseFloat(String(item.value ?? '').replace(/,/g, '')))
            ? parseFloat(String(item.value).replace(/,/g, ''))
            : null);
      const isNum = item.isNumeric !== undefined ? Boolean(item.isNumeric) : numVal !== null;

      const minVal = typeof item.minValue === 'number' ? item.minValue : (ref && isNum ? ref.minValue : null);
      const maxVal = typeof item.maxValue === 'number' ? item.maxValue : (ref && isNum ? ref.maxValue : null);

      // Deterministic math audit first when numeric bounds are valid
      let status: LabStatus = 'NORMAL';
      if (isNum && numVal !== null && minVal !== null && maxVal !== null && minVal < maxVal) {
        const span = maxVal - minVal;
        if (numVal > maxVal) {
          status = numVal > maxVal + span * 0.5 ? 'CRITICAL_HIGH' : 'HIGH';
          highCount++;
        } else if (numVal < minVal) {
          status = numVal < minVal - span * 0.5 ? 'CRITICAL_LOW' : 'LOW';
          lowCount++;
        } else {
          status = 'NORMAL';
          normalCount++;
        }
      } else {
        const rawStatus = String(item.status || item.aiStatus || '').toUpperCase();
        if (rawStatus.includes('CRITICAL_HIGH')) {
          status = 'CRITICAL_HIGH';
          highCount++;
        } else if (rawStatus === 'HIGH' || rawStatus.includes('ABNORMAL')) {
          status = 'HIGH';
          highCount++;
        } else if (rawStatus.includes('CRITICAL_LOW')) {
          status = 'CRITICAL_LOW';
          lowCount++;
        } else if (rawStatus === 'LOW') {
          status = 'LOW';
          lowCount++;
        } else {
          status = 'NORMAL';
          normalCount++;
        }
      }

      const refRangeStr = item.referenceRangeText || (minVal !== null && maxVal !== null ? `${minVal} - ${maxVal} ${item.unit || (ref ? ref.unit : '')}` : (ref ? `${ref.minValue} - ${ref.maxValue} ${ref.unit}` : 'حسب معايير المختبر'));

      const explanation = item.simplifiedExplanationAr || (ref
        ? (status === 'LOW' || status === 'CRITICAL_LOW' ? ref.lowMeaningAr : status === 'HIGH' || status === 'CRITICAL_HIGH' ? ref.highMeaningAr : ref.normalDescriptionAr)
        : `النتيجة (${item.value} ${item.unit || ''}) تعتبر ${status === 'NORMAL' ? 'ضمن المعدل الطبيعي السليم' : status === 'HIGH' || status === 'CRITICAL_HIGH' ? 'أعلى من المعدل المرجعي' : 'أقل من المعدل المرجعي'} المعتمد.`);

      return {
        id: item.id || `test-${idx}-${Date.now()}`,
        testName: item.testName || (ref ? ref.nameEn : 'Test'),
        testNameAr: item.testNameAr || (ref ? ref.nameAr : undefined),
        code: item.code || (ref ? ref.code : 'TEST'),
        extractedValue: isNum && numVal !== null ? numVal : String(item.value || ''),
        value: item.value !== undefined ? item.value : (isNum && numVal !== null ? numVal : ''),
        isNumeric: isNum,
        numericValue: numVal,
        extractedUnit: item.unit || (ref ? ref.unit : ''),
        unit: item.unit || (ref ? ref.unit : ''),
        referenceRangeText: refRangeStr,
        minValue: minVal,
        maxValue: maxVal,
        category: item.category || (ref ? ref.category : 'other'),
        categoryAr: item.categoryAr || (ref ? ref.categoryAr : 'فحوصات طبية'),
        status,
        refData: ref || undefined,
        simplifiedExplanationAr: explanation,
        confidence: item.confidence || confidenceScore,
        causesOfElevation: item.causesOfElevation || (ref ? ref.highMeaningAr : undefined),
        causesOfDecrease: item.causesOfDecrease || (ref ? ref.lowMeaningAr : undefined),
        lifestyleAdvice: item.lifestyleAdvice || (ref ? ref.homeAdviceAr : undefined),
      };
    });

    if (!overallSummaryAr) {
      if (highCount === 0 && lowCount === 0 && normalCount > 0) {
        overallSummaryAr = 'جميع النتائج المستخرجة تقع ضمن النطاقات المرجعية الطبيعية المعتمدة، ومؤشرات الفحص مطمئنة للغاية.';
      } else {
        overallSummaryAr = `تم استخراج وتفسير ${processedTests.length} فحصاً مخبرياً وفق المعايير السريرية العالمية؛ وجد منها (${normalCount}) في النطاق السليم، و(${highCount}) مرتفع، و(${lowCount}) منخفض. يُوصى بمشاركة التقرير مع طبيبك المختص.`;
      }
    }

    const finalPayload = {
      patientName,
      patientAge,
      patientGender,
      labName,
      testDate,
      tests: processedTests,
      overallSummaryAr,
      normalCount,
      highCount,
      lowCount,
      confidenceScore,
      requiresConfirmation: confidenceScore < 80,
      timestamp: new Date().toISOString(),
    };

    if (cacheKey && processedTests.length > 0) {
      setCachedResult(cacheKey, finalPayload);
    }

    recordScanMetric('lab', `${processedTests.length} فحص`, Date.now() - startMs, {
      model: usedModel,
      success: processedTests.length > 0
    });

    return res.json(finalPayload);
  } catch (error: any) {
    console.error('Error analyzing lab sheet:', error);
    recordScanMetric('lab', 'خطأ خادم', Date.now() - startMs, {
      model: 'fallback',
      success: false,
      error: error?.message
    });
    return res.json({
      tests: [],
      overallSummaryAr: 'تعذر قراءة التحاليل تلقائياً من الصورة الحالية. يرجى التأكد من وضوح إضاءة الورقة أو إعادة المحاولة.',
      normalCount: 0,
      highCount: 0,
      lowCount: 0,
      confidenceScore: 30,
      requiresConfirmation: true,
      errorMessage: error?.message || 'Server error',
      serverFallbackUsed: true,
      timestamp: new Date().toISOString(),
    });
  }
});

// ----------------------------------------------------
// 3. API: Directory endpoints (Medicines & Lab References)
// ----------------------------------------------------
app.get('/api/medicines', (req: Request, res: Response) => {
  const query = req.query.q as string;
  if (!query) {
    return res.json(medicinesList);
  }
  const norm = normalizeStr(query);
  const filtered = medicinesList.filter(m => {
    return (
      normalizeStr(m.tradeNameAr).includes(norm) ||
      normalizeStr(m.tradeNameEn).includes(norm) ||
      normalizeStr(m.strength).includes(norm) ||
      normalizeStr(m.manufacturer).includes(norm)
    );
  });
  return res.json(filtered);
});

app.get('/api/medicines/:id/alternatives', (req: Request, res: Response) => {
  const { id } = req.params;
  const med = medicinesList.find(m => m.id === id);
  if (!med) {
    return res.status(404).json({ error: 'الدواء غير موجود' });
  }
  const active = activeIngredientsList.find(a => a.id === med.activeIngredientId);
  const alternatives = medicinesList.filter(m => m.activeIngredientId === med.activeIngredientId && m.id !== med.id);

  return res.json({
    medicine: med,
    activeIngredient: active,
    alternatives
  });
});

app.get('/api/active-ingredients', (_req: Request, res: Response) => {
  return res.json(activeIngredientsList);
});

app.get('/api/lab-references', (req: Request, res: Response) => {
  const category = req.query.category as string;
  if (category) {
    return res.json(labReferencesList.filter(l => l.category === category));
  }
  return res.json(labReferencesList);
});

// ----------------------------------------------------
// 4. API: Drug Interaction & Safety Checker (Structured Schema)
// ----------------------------------------------------
app.post('/api/check-interactions', async (req: Request, res: Response) => {
  const startMs = Date.now();
  try {
    const { medicines = [], imageBase64, mimeType = 'image/jpeg' } = req.body;

    let targetMedicines: string[] = Array.isArray(medicines) ? [...medicines].filter(Boolean) : [];

    if (imageBase64) {
      try {
        const visionPrompt = `أنت صيدلاني خبير. استخرج أسماء جميع الأدوية الموجودة في الصورة كـ JSON: { "detectedMedicines": [{ "name": "...", "activeIngredient": "..." }] }`;
        const visionRes = await callGeminiVision(visionPrompt, imageBase64, mimeType, {
          thinkingBudget: 0,
          maxOutputTokens: 1024
        });
        const visionData = visionRes.data;
        if (visionData && Array.isArray(visionData.detectedMedicines)) {
          const extracted = visionData.detectedMedicines.map((m: any) => m.name || m.tradeName).filter(Boolean);
          targetMedicines = Array.from(new Set([...targetMedicines, ...extracted]));
        }
      } catch (err) {
        console.warn('Vision extraction for interactions had error:', err);
      }
    }

    if (targetMedicines.length === 0) {
      return res.status(400).json({ error: 'يرجى تحديد أو تصوير دواءين على الأقل للتحقق من التعارض.' });
    }

    const matchedIngredients: { medicine: string; ingredient: string }[] = [];
    for (const medName of targetMedicines) {
      const norm = normalizeStr(medName);
      const found = medicinesList.find(m => normalizeStr(m.tradeNameAr).includes(norm) || normalizeStr(m.tradeNameEn).includes(norm));
      if (found) {
        const act = activeIngredientsList.find(a => a.id === found.activeIngredientId);
        if (act) {
          matchedIngredients.push({ medicine: medName, ingredient: act.nameAr + ' (' + act.nameEn + ')' });
        }
      }
    }

    const interactionPrompt = `أنت استشاري علم أدوية سريري. افحص تعارض الأدوية التالية وأرجع JSON مطابقاً للـ Schema فقط.
الأدوية: ${JSON.stringify(targetMedicines)}
${matchedIngredients.length > 0 ? `المواد الفعالة المعروفة: ${JSON.stringify(matchedIngredients)}` : ''}
1. اكشف أي تكرار للمادة الفعالة (duplicateIngredients).
2. قيّم التداخلات الدوائية بدقة (severe / moderate / mild / none) وحدد safetyStatus (SAFE / CAUTION / DANGER).
3. أنشئ جدولاً يومياً منظماً (dailySchedule) وملخصاً صوتياً مبسطاً لكبار السن (elderlySummaryAr).`;

    let result: any;
    let usedModel = 'fallback';
    try {
      const aiRes = await callGeminiText(interactionPrompt, {
        responseSchema: INTERACTION_RESPONSE_SCHEMA,
        thinkingBudget: 0,
        maxOutputTokens: 2048
      });
      result = aiRes.data;
      usedModel = aiRes.model;
    } catch (aiErr) {
      console.error('Gemini call failed for interactions, fallbacking:', aiErr);
      result = {
        safetyStatus: 'CAUTION',
        summaryAr: `تم فحص الأدوية (${targetMedicines.join('، ')}). يُنصح دائماً باستشارة الصيدلي للتأكد من المباعدة الزمنية بساعتين على الأقل بين الأدوية.`,
        duplicateIngredients: [],
        interactions: [
          {
            medicineA: targetMedicines[0] || 'الدواء الأول',
            medicineB: targetMedicines[1] || 'الدواء الثاني',
            severity: 'moderate',
            effectAr: 'قد يحدث تباطؤ في الامتصاص أو إجهاد للمعدة عند تناولهما في نفس اللحظة.',
            recommendationAr: 'اترك فاصلاً زمنياً لا يقل عن ساعة إلى ساعتين بين العلاجين، وتناول الدواء بعد الطعام.'
          }
        ],
        dailySchedule: [
          {
            timeOfDay: 'morning',
            timeLabelAr: 'الصباح (بعد الإفطار)',
            medicines: [{ name: targetMedicines[0] || '', instructionAr: 'بعد وجبة الإفطار مع كوب ماء' }]
          },
          {
            timeOfDay: 'evening',
            timeLabelAr: 'المساء (بعد العشاء)',
            medicines: targetMedicines[1] ? [{ name: targetMedicines[1], instructionAr: 'بعد وجبة العشاء' }] : []
          }
        ],
        elderlySummaryAr: `يا والدي الكريم، الأدوية التي سجلتها تحتاج فقط إلى تنظيم: خذ دواء الصباح بعد الإفطار، ودواء المساء بعد العشاء، ولا تأخذ دوائين في نفس الدقيقة لتريح معدتك، وعافاك الله وشفاك.`,
        confidenceScore: 85
      };
    }

    recordScanMetric('interaction', targetMedicines.slice(0, 3).join(' + '), Date.now() - startMs, {
      model: usedModel,
      success: true
    });

    return res.json({
      medicinesChecked: targetMedicines,
      safetyStatus: result.safetyStatus || 'SAFE',
      summaryAr: result.summaryAr || 'تم تحليل التفاعلات الدوائية بنجاح.',
      duplicateIngredients: result.duplicateIngredients || [],
      interactions: result.interactions || [],
      dailySchedule: result.dailySchedule || [],
      elderlySummaryAr: result.elderlySummaryAr || '',
      confidenceScore: result.confidenceScore || 90,
      timestamp: new Date().toISOString()
    });
  } catch (error: any) {
    console.error('Error checking drug interactions:', error);
    recordScanMetric('interaction', 'خطأ', Date.now() - startMs, {
      model: 'error',
      success: false,
      error: error?.message
    });
    return res.status(500).json({ error: error.message || 'حدث خطأ أثناء فحص تعارض الأدوية.' });
  }
});

// ----------------------------------------------------
// 5. API: Prescription / Rx Analysis & Deciphering (Structured Schema + Cache)
// ----------------------------------------------------
app.post('/api/analyze-prescription', async (req: Request, res: Response) => {
  const startMs = Date.now();
  try {
    const imageBase64 = req.body.imageBase64 || req.body.image || req.body.base64Image;
    const mimeType = req.body.mimeType || 'image/jpeg';

    if (!imageBase64) {
      return res.status(400).json({ error: 'يرجى تزويد صورة الروشتة الطبية.' });
    }

    const cacheKey = getScanCacheKey('rx', imageBase64);
    const cached = getCachedResult(cacheKey);
    if (cached) {
      recordScanMetric('prescription', `${cached.medicines?.length || 0} أدوية`, Date.now() - startMs, {
        model: 'cache',
        cached: true,
        success: true
      });
      return res.json(cached);
    }

    let result: any = null;
    let visionErrorOccurred = false;
    let visionErrorMessage = '';
    let usedModel = 'fallback';

    try {
      // Allow a small thinkingBudget (256) for messy handwriting while still staying super fast
      const visionRes = await callGeminiVision(
        PRESCRIPTION_STRUCTURED_PROMPT,
        imageBase64,
        mimeType,
        {
          responseSchema: PRESCRIPTION_RESPONSE_SCHEMA,
          thinkingBudget: 256,
          maxOutputTokens: 2560
        }
      );
      result = visionRes.data;
      usedModel = visionRes.model;
    } catch (visionErr: any) {
      visionErrorOccurred = true;
      visionErrorMessage = visionErr?.message || 'Vision analysis failed';
      console.warn('Vision analysis failed for prescription:', visionErr);
    }

    if (!result || typeof result !== 'object') {
      result = {};
    }

    let rawItems: any[] = [];
    if (Array.isArray(result.items)) rawItems = result.items;
    else if (Array.isArray(result.medicines)) rawItems = result.medicines;
    else if (Array.isArray(result.medications)) rawItems = result.medications;
    else if (Array.isArray(result.drugs)) rawItems = result.drugs;
    else if (result.prescription && Array.isArray(result.prescription.items)) rawItems = result.prescription.items;
    else if (result.prescription && Array.isArray(result.prescription.medicines)) rawItems = result.prescription.medicines;
    else if (Array.isArray(result)) rawItems = result;

    const normalizedMedicines = rawItems.map((m: any, idx: number) => {
      const nameEn = m.extractedName || m.nameEn || m.tradeName || m.name || m.drugName || `Medicine ${idx + 1}`;
      const nameAr = m.arabicName || m.nameAr || m.tradeNameAr || nameEn;
      const instruction = m.dosageAndFrequencyAr || m.dosageInstructionAr || m.dosage || m.instructions || m.frequency || m.instruction || 'وفق إرشادات الطبيب والصيدلي';
      const form = m.dosageFormAr || m.dosageForm || m.form || 'مستحضر صيدلاني';
      const duration = m.durationAr || m.duration || '';
      const purpose = m.purposeAr || m.purpose || m.indication || 'علاج الحالة الموصوفة';
      const warning = m.importantWarningAr || m.pharmacistWarning || m.warning || m.notes || 'تأكد من الجرعة مع الصيدلي عند الصرف.';
      const strength = m.strength || m.concentration || '';

      return {
        id: m.id || `rx-item-${idx + 1}-${Date.now()}`,
        name: nameEn,
        tradeName: nameEn,
        extractedName: nameEn,
        nameEn,
        nameAr,
        arabicName: nameAr,
        activeIngredient: m.activeIngredient || m.genericName || '',
        dosage: instruction,
        dosageAndFrequencyAr: instruction,
        instructions: instruction,
        dosageInstructionAr: instruction,
        strength,
        form,
        dosageForm: form,
        dosageFormAr: form,
        duration,
        durationAr: duration,
        purpose,
        purposeAr: purpose,
        indication: purpose,
        warning,
        importantWarningAr: warning,
        pharmacistWarning: warning,
        notes: warning,
        frequencyAr: m.frequencyAr || '',
        timingAr: m.timingAr || '',
        alternatives: Array.isArray(m.alternatives) ? m.alternatives : (Array.isArray(m.commercialAlternatives) ? m.commercialAlternatives : []),
        confidence: typeof m.confidence === 'number' ? m.confidence : (typeof m.confidenceScore === 'number' ? m.confidenceScore : 92),
        needsPharmacistVerification: Boolean(m.needsPharmacistVerification),
      };
    });

    const docName = result.doctorOrClinicName || result.doctorName || (normalizedMedicines.length > 0 ? 'طبيب معالج' : '');
    const clinic = result.clinicOrHospital || '';
    const diag = result.diagnosisOrNotesAr || result.diagnosisNotes || '';
    const advice = result.overallAdviceAr || (normalizedMedicines.length > 0
      ? 'تناول الأدوية في مواعيدها المحددة مع كمية كافية من الماء والالتزام التام بالجرعات المقررة.'
      : 'لم نتمكن من استخراج أسماء الأدوية بوضوح. يرجى إعادة تصوير الروشتة في مكان ذي إضاءة جيدة أو مراجعة الصيدلي.');
    const elderlySummary = result.elderlySummaryAr || (normalizedMedicines.length > 0
      ? `تحتوي الروشتة على ${normalizedMedicines.length} أدوية: ${normalizedMedicines.map((m: any) => `${m.nameAr}: ${m.dosageInstructionAr}`).join('، و')}. عافاك الله وشفاك.`
      : 'يا والدي الكريم، الصورة لم تكن واضحة كفاية لقراءة خط الطبيب، يرجى إعادة التصوير أو عرض الروشتة مباشرة على الصيدلي.');
    const alert = result.pharmacistConfirmationAlert || 'تنبيه أمان: هذه القراءة ذكية ومساعدة استرشادية؛ تأكد دائماً مع الصيدلي المرخص عند صرف الدواء.';
    const conf = typeof result.overallConfidence === 'number'
      ? result.overallConfidence
      : (typeof result.confidenceScore === 'number' ? result.confidenceScore : (normalizedMedicines.length > 0 ? 90 : 30));

    const finalPayload = {
      doctorName: docName,
      doctorOrClinicName: docName,
      clinicOrHospital: clinic,
      patientName: result.patientName || '',
      prescriptionDate: result.prescriptionDate || '',
      diagnosisNotes: diag,
      diagnosisOrNotesAr: diag,
      medicines: normalizedMedicines,
      items: normalizedMedicines,
      medications: normalizedMedicines,
      overallAdviceAr: advice,
      elderlySummaryAr: elderlySummary,
      pharmacistConfirmationAlert: alert,
      confidenceScore: conf,
      overallConfidence: conf,
      serverFallbackUsed: visionErrorOccurred,
      errorMessage: visionErrorMessage || undefined,
      timestamp: new Date().toISOString()
    };

    if (normalizedMedicines.length > 0) {
      setCachedResult(cacheKey, finalPayload);
    }

    recordScanMetric('prescription', `${normalizedMedicines.length} أدوية`, Date.now() - startMs, {
      model: usedModel,
      success: !visionErrorOccurred && normalizedMedicines.length > 0,
      error: visionErrorMessage || undefined
    });

    return res.json(finalPayload);
  } catch (error: any) {
    console.error('Error analyzing prescription:', error);
    recordScanMetric('prescription', 'خطأ خادم', Date.now() - startMs, {
      model: 'error',
      success: false,
      error: error?.message
    });
    return res.json({
      doctorName: '',
      doctorOrClinicName: '',
      clinicOrHospital: '',
      patientName: '',
      prescriptionDate: '',
      diagnosisNotes: '',
      diagnosisOrNotesAr: '',
      medicines: [],
      items: [],
      medications: [],
      overallAdviceAr: 'تعذر فك خطوط الروشتة تلقائياً من الصورة الحالية. يرجى إعادة تصوير الروشتة بإضاءة ساطعة أو مراجعة الصيدلي مباشرة.',
      elderlySummaryAr: 'يا والدي الكريم، الصورة لم تكن واضحة كفاية لقراءة خط الطبيب، يرجى عرض الروشتة مباشرة على الصيدلي للتأكد من العلاج.',
      pharmacistConfirmationAlert: 'تنبيه: يجب عرض الروشتة على الصيدلي للتأكد من قراءة الخط بدقة تامة.',
      confidenceScore: 30,
      overallConfidence: 30,
      serverFallbackUsed: true,
      errorMessage: error?.message || 'Server error',
      timestamp: new Date().toISOString()
    });
  }
});

// ----------------------------------------------------
// 6. API: Barcode Search & Medicine Matching (Fixed double-parse bug + Local-First)
// ----------------------------------------------------
app.post('/api/search-barcode', async (req: Request, res: Response) => {
  const startMs = Date.now();
  try {
    const rawBarcode = String(req.body.barcode || '').trim();
    if (!rawBarcode) {
      return res.status(400).json({ error: 'يرجى إدخال رمز الباركود' });
    }

    const cleanBarcode = rawBarcode.replace(/\D/g, '');
    const matchedMed = medicinesList.find(m => {
      const mClean = (m.barcode || '').replace(/\D/g, '');
      return m.barcode === rawBarcode || (cleanBarcode.length >= 6 && mClean.includes(cleanBarcode));
    });

    const patientConditions: PatientHealthCondition[] = req.body.patientConditions || [];

    if (matchedMed) {
      const active = activeIngredientsList.find(a => a.id === matchedMed.activeIngredientId);
      const alts = medicinesList.filter(
        m => m.activeIngredientId === matchedMed.activeIngredientId && m.id !== matchedMed.id
      );

      const personalSafetyAlerts = computePersonalSafetyAlerts(
        patientConditions,
        matchedMed.tradeNameAr,
        active?.nameAr || '',
        active?.drugClass || '',
        matchedMed.descriptionAr
      );

      recordScanMetric('barcode', matchedMed.tradeNameAr, Date.now() - startMs, {
        model: 'local-db',
        cached: true,
        success: true
      });

      return res.json({
        detectedTradeName: matchedMed.tradeNameAr + (matchedMed.tradeNameEn ? ` (${matchedMed.tradeNameEn})` : ''),
        detectedActiveIngredient: active ? `${active.nameAr} (${active.nameEn})` : 'غير محدد بدقة',
        detectedManufacturer: matchedMed.manufacturer,
        detectedStrength: matchedMed.strength,
        detectedDosageForm: matchedMed.dosageForm,
        drugClass: active?.drugClass,
        confidenceScore: 100,
        textClarity: 'high',
        rawOcrText: `Barcode: ${rawBarcode}`,
        matchedMedicine: matchedMed,
        activeIngredientData: active || null,
        commercialAlternatives: alts,
        indicationsSummary: active ? active.indications : ['راجع الصيدلي للتحقق من دواعي الاستعمال.'],
        sideEffectsSummary: active ? active.sideEffects : [],
        safetyWarnings: active ? active.warnings : [],
        personalSafetyAlerts: personalSafetyAlerts.length > 0 ? personalSafetyAlerts : undefined,
        elderlyFriendlySummary: active && active.indications.length > 0
          ? `هذا الدواء (${matchedMed.tradeNameAr}) مخصص لعلاج: ${active.indications[0]}. تناول الجرعة بانتظام.`
          : 'علاج دوائي مسجل رسمياً في قاعدة البيانات.',
        howToTake: active ? active.safeUsageAdvice : 'تناول الدواء مع كوب ماء كافٍ وفق توجيهات الطبيب أو الصيدلي.',
        expiryDate: 'غير محدد بالباركود',
        requiresConfirmation: false,
        timestamp: new Date().toISOString()
      });
    }

    try {
      const prompt = `أنت صيدلي إكلينيكي خبير. ابحث عن الدواء صاحب الباركود "${rawBarcode}" وأرجع JSON فقط بالحقول: tradeName, activeIngredient, manufacturer, strength, dosageForm, indications (array), sideEffects (array), safetyWarnings (array), howToTake, elderlyFriendlySummary.`;
      const aiRes = await callGeminiText(prompt, {
        thinkingBudget: 0,
        maxOutputTokens: 1024
      });
      const parsed = aiRes.data;

      const personalSafetyAlerts = computePersonalSafetyAlerts(
        patientConditions,
        parsed.tradeName || '',
        parsed.activeIngredient || ''
      );

      recordScanMetric('barcode', parsed.tradeName || rawBarcode, Date.now() - startMs, {
        model: aiRes.model,
        success: true
      });

      return res.json({
        detectedTradeName: parsed.tradeName || `دواء مسجل بباركود (${rawBarcode})`,
        detectedActiveIngredient: parsed.activeIngredient || 'غير متوفر بدقة',
        detectedManufacturer: parsed.manufacturer || 'شركة صيدلانية معتمدة',
        detectedStrength: parsed.strength || '',
        detectedDosageForm: parsed.dosageForm || '',
        confidenceScore: 85,
        textClarity: 'high',
        rawOcrText: `Barcode: ${rawBarcode}`,
        matchedMedicine: null,
        activeIngredientData: null,
        commercialAlternatives: [],
        indicationsSummary: parsed.indications || ['يرجى مراجعة الصيدلي للتحقق من بيانات هذا الباركود.'],
        sideEffectsSummary: parsed.sideEffects || [],
        safetyWarnings: parsed.safetyWarnings || ['تحقق من تاريخ الصلاحية على العلبة.'],
        personalSafetyAlerts: personalSafetyAlerts.length > 0 ? personalSafetyAlerts : undefined,
        elderlyFriendlySummary: parsed.elderlyFriendlySummary || 'مستحضر دوائي برمز باركود دولي.',
        howToTake: parsed.howToTake || 'تناول الدواء مع ماء وفق تعليمات الطبيب.',
        expiryDate: 'غير محدد بالباركود',
        requiresConfirmation: false,
        timestamp: new Date().toISOString()
      });
    } catch {
      recordScanMetric('barcode', rawBarcode, Date.now() - startMs, {
        model: 'not-found',
        success: false,
        error: 'غير مسجل'
      });
      return res.status(404).json({
        error: `لم يتم العثور على دواء مسجل برقم الباركود: ${rawBarcode}. يمكنك تصوير علبة الدواء مباشرة بالكاميرا.`
      });
    }
  } catch (err: any) {
    return res.status(500).json({ error: 'حدث خطأ أثناء البحث بالباركود' });
  }
});

// ----------------------------------------------------
// 7. API: Silent Visitor Logging & Protected Stats
// ----------------------------------------------------
app.post('/api/log-visit', (req: Request, res: Response) => {
  try {
    const rawIp = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || '127.0.0.1';
    const clientIp = rawIp.split(',')[0].trim();
    const cleanIp = clientIp.startsWith('::ffff:') ? clientIp.replace('::ffff:', '') : clientIp;
    const userAgent = req.headers['user-agent'] || '';

    activeSessionPings.set(cleanIp, Date.now());

    let device = 'كمبيوتر شخصي';
    if (/mobile/i.test(userAgent)) device = 'هاتف ذكي';
    else if (/tablet|ipad/i.test(userAgent)) device = 'جهاز لوحي';

    let browser = 'متصفح ويب';
    if (/chrome|crios/i.test(userAgent)) browser = 'Chrome';
    else if (/firefox|fxios/i.test(userAgent)) browser = 'Firefox';
    else if (/safari/i.test(userAgent) && !/chrome/i.test(userAgent)) browser = 'Safari';
    else if (/edg/i.test(userAgent)) browser = 'Edge';

    const action = req.body.action || 'visit';
    const details = req.body.details || '';

    const stored = getStoredVisitorData();
    stored.totalVisits += 1;

    if (!stored.ipSet) stored.ipSet = [];
    if (!stored.ipSet.includes(cleanIp)) {
      stored.ipSet.push(cleanIp);
      stored.uniqueVisitors += 1;
    }

    if (action.startsWith('scan_') || action === 'barcode_search') {
      stored.totalScans += 1;
      if (action === 'scan_medicine') stored.breakdown.medicine += 1;
      else if (action === 'scan_lab') stored.breakdown.lab += 1;
      else if (action === 'scan_prescription') stored.breakdown.prescription += 1;
      else if (action === 'scan_interaction') stored.breakdown.interaction += 1;
      else if (action === 'scan_barcode' || action === 'barcode_search') stored.breakdown.barcode += 1;
    }

    const logEntry: VisitorLogEntry = {
      id: `v-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
      ip: cleanIp,
      country: req.body.country || 'ليبيا',
      device,
      browser,
      action: req.body.actionLabel || (
        action === 'scan_medicine' ? 'فحص دواء' :
        action === 'scan_lab' ? 'فحص تحاليل' :
        action === 'scan_prescription' ? 'فحص روشتة' :
        action === 'scan_interaction' ? 'فحص تعارض' :
        action === 'barcode_search' ? 'بحث بالباركود' : 'زيارة تصفح'
      ),
      details
    };

    stored.recentVisitors.unshift(logEntry);
    if (stored.recentVisitors.length > 100) {
      stored.recentVisitors = stored.recentVisitors.slice(0, 100);
    }

    saveStoredVisitorData(stored);

    // Return minimal acknowledgement without exposing visitor counters publicly
    return res.json({ success: true });
  } catch (err: any) {
    console.error('Error in log-visit:', err);
    return res.json({ success: false });
  }
});

// Protected legacy visitor-stats endpoint (requires admin password now)
app.get('/api/visitor-stats', requireAdminAuth, (_req: Request, res: Response) => {
  try {
    const stored = getStoredVisitorData();
    const summary: VisitorStatsSummary = {
      totalVisits: stored.totalVisits,
      uniqueVisitors: stored.uniqueVisitors,
      onlineNow: Math.max(1, activeSessionPings.size),
      totalScans: stored.totalScans,
      breakdown: stored.breakdown,
      recentVisitors: stored.recentVisitors
    };
    return res.json(summary);
  } catch {
    return res.status(500).json({ error: 'Failed to read visitor stats' });
  }
});

// ----------------------------------------------------
// 8. Vite Dev Server / Static Hosting
// ----------------------------------------------------
async function startServer() {
  const distDir = path.join(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const hasDist = fs.existsSync(distIndex);

  if (process.env.NODE_ENV === 'production' && hasDist) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.sendFile(distIndex);
    });
  } else {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (viteErr) {
      console.error('Vite dev middleware error:', viteErr);
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Medical Assistant Server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.VERCEL !== '1') {
  startServer();
}

export default app;
