import { Router, Request, Response } from 'express';
import { isAiConfigured } from '../services/geminiService.ts';

const router = Router();

router.get('/api/health', (_req: Request, res: Response) => {
  return res.json({
    status: 'ok',
    uptimeSeconds: Math.floor(process.uptime()),
    aiConfigured: isAiConfigured(),
    adminConfigured: Boolean(process.env.ADMIN_ACCESS_CODE),
    timestamp: new Date().toISOString(),
  });
});

export default router;
