import { Router, Request, Response } from 'express';
import { VisitorLogEntry, VisitorStatsSummary } from '../../src/types.ts';
import {
  adminAuthRateLimiter,
  extractClientIp,
  hashIp,
  maskIp,
  timingSafeCompare,
} from '../middleware/security.ts';
import {
  getStoredVisitorData,
  saveStoredVisitorData,
  recordActiveSession,
  getActiveOnlineCount,
  MAX_STORED_IP_HASHES,
} from '../repositories/visitorRepository.ts';

const router = Router();

router.post('/api/log-visit', (req: Request, res: Response) => {
  try {
    const clientIp = extractClientIp(req);
    const userAgent = req.headers['user-agent'] || '';

    let device = 'كمبيوتر شخصي';
    if (/mobile/i.test(userAgent)) device = 'هاتف ذكي';
    else if (/tablet|ipad/i.test(userAgent)) device = 'جهاز لوحي';

    let browser = 'متصفح ويب';
    if (/chrome|crios/i.test(userAgent)) browser = 'Chrome';
    else if (/firefox|fxios/i.test(userAgent)) browser = 'Firefox';
    else if (/safari/i.test(userAgent) && !/chrome/i.test(userAgent)) browser = 'Safari';
    else if (/edg/i.test(userAgent)) browser = 'Edge';

    const action = String(req.body.action || 'visit').slice(0, 60);
    const details = String(req.body.details || '').slice(0, 160);
    const ipHash = hashIp(clientIp);

    recordActiveSession(ipHash);

    const stored = getStoredVisitorData();
    stored.totalVisits += 1;

    if (!stored.ipSet) stored.ipSet = [];
    if (!stored.ipSet.includes(ipHash)) {
      stored.ipSet.push(ipHash);
      if (stored.ipSet.length > MAX_STORED_IP_HASHES) {
        stored.ipSet = stored.ipSet.slice(-MAX_STORED_IP_HASHES);
      }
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
      ip: maskIp(clientIp),
      country: String(req.body.country || 'ليبيا').slice(0, 60),
      device,
      browser,
      action: String(req.body.actionLabel || (
        action === 'scan_medicine' ? 'فحص دواء' :
        action === 'scan_lab' ? 'فحص تحاليل' :
        action === 'scan_prescription' ? 'فحص روشتة' :
        action === 'scan_interaction' ? 'فحص تعارض' :
        action === 'barcode_search' ? 'بحث بالباركود' : 'زيارة تصفح'
      )).slice(0, 80),
      details,
    };

    stored.recentVisitors.unshift(logEntry);
    if (stored.recentVisitors.length > 80) {
      stored.recentVisitors = stored.recentVisitors.slice(0, 80);
    }

    saveStoredVisitorData(stored);

    return res.json({
      success: true,
      totalVisits: stored.totalVisits,
      uniqueVisitors: stored.uniqueVisitors,
    });
  } catch (err: any) {
    console.error('Error in log-visit:', err);
    return res.json({ success: false });
  }
});

// Public aggregate stats only (never exposes recentVisitors or IP details)
router.get('/api/visitor-stats', (_req: Request, res: Response) => {
  try {
    const stored = getStoredVisitorData();
    const summary: VisitorStatsSummary = {
      totalVisits: stored.totalVisits,
      uniqueVisitors: stored.uniqueVisitors,
      onlineNow: getActiveOnlineCount(),
      totalScans: stored.totalScans,
      breakdown: stored.breakdown,
    };
    return res.json(summary);
  } catch (err: any) {
    return res.status(500).json({ error: 'تعذر قراءة الإحصائيات العامة.' });
  }
});

// Server-authenticated admin endpoint for detailed visitor logs
router.post('/api/admin/visitor-logs', adminAuthRateLimiter, (req: Request, res: Response) => {
  try {
    const expectedCode = (process.env.ADMIN_ACCESS_CODE || '').trim();
    if (!expectedCode) {
      return res.status(503).json({
        error: 'لم يتم تهيئة رمز مرور المدير (ADMIN_ACCESS_CODE) في إعدادات الخادم بعد.',
      });
    }

    const providedCode = String(req.body?.adminCode || '').trim();
    if (!providedCode || !timingSafeCompare(providedCode, expectedCode)) {
      return res.status(401).json({
        error: 'رمز المرور غير صحيح. هذه البوابة مخصصة لمدير النظام فقط.',
      });
    }

    const stored = getStoredVisitorData();
    const summary: VisitorStatsSummary = {
      totalVisits: stored.totalVisits,
      uniqueVisitors: stored.uniqueVisitors,
      onlineNow: getActiveOnlineCount(),
      totalScans: stored.totalScans,
      breakdown: stored.breakdown,
      recentVisitors: stored.recentVisitors,
    };
    return res.json(summary);
  } catch (err: any) {
    return res.status(500).json({ error: 'تعذر قراءة سجل الزوار التفصيلي.' });
  }
});

export default router;
