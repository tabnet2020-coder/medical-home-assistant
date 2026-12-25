import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import app from '../server.ts';

describe('Visitor Analytics & Admin Gateway Security', () => {
  const tempLogPath = path.join(os.tmpdir(), `mha_visitors_test_${Date.now()}.json`);
  const originalAdminCode = process.env.ADMIN_ACCESS_CODE;
  const originalLogPath = process.env.VISITORS_LOG_PATH;

  beforeAll(() => {
    process.env.VISITORS_LOG_PATH = tempLogPath;
  });

  beforeEach(() => {
    if (fs.existsSync(tempLogPath)) {
      fs.unlinkSync(tempLogPath);
    }
  });

  afterAll(() => {
    if (fs.existsSync(tempLogPath)) {
      fs.unlinkSync(tempLogPath);
    }
    if (originalAdminCode === undefined) delete process.env.ADMIN_ACCESS_CODE;
    else process.env.ADMIN_ACCESS_CODE = originalAdminCode;

    if (originalLogPath === undefined) delete process.env.VISITORS_LOG_PATH;
    else process.env.VISITORS_LOG_PATH = originalLogPath;
  });

  it('GET /api/visitor-stats exposes only aggregate counts and never recentVisitors', async () => {
    const res = await request(app).get('/api/visitor-stats');

    expect(res.status).toBe(200);
    expect(typeof res.body.totalVisits).toBe('number');
    expect(typeof res.body.uniqueVisitors).toBe('number');
    expect(typeof res.body.onlineNow).toBe('number');
    expect(res.body.breakdown).toBeDefined();
    expect(res.body.recentVisitors).toBeUndefined();
  });

  it('POST /api/admin/visitor-logs returns 503 when ADMIN_ACCESS_CODE is not configured', async () => {
    delete process.env.ADMIN_ACCESS_CODE;

    const res = await request(app)
      .post('/api/admin/visitor-logs')
      .set('X-Forwarded-For', '10.0.0.11')
      .send({ adminCode: 'tabony2026' });

    expect(res.status).toBe(503);
    expect(res.body.recentVisitors).toBeUndefined();
  });

  it('POST /api/admin/visitor-logs rejects legacy hardcoded codes and wrong codes with 401', async () => {
    process.env.ADMIN_ACCESS_CODE = 'StrongProdSecret!2026';

    const legacyRes = await request(app)
      .post('/api/admin/visitor-logs')
      .set('X-Forwarded-For', '10.0.0.12')
      .send({ adminCode: 'tabony2026' });

    expect(legacyRes.status).toBe(401);
    expect(legacyRes.body.recentVisitors).toBeUndefined();

    const shortLegacyRes = await request(app)
      .post('/api/admin/visitor-logs')
      .set('X-Forwarded-For', '10.0.0.13')
      .send({ adminCode: '2026' });

    expect(shortLegacyRes.status).toBe(401);
  });

  it('logs visits with masked IP and allows authenticated admin access to detailed logs', async () => {
    process.env.ADMIN_ACCESS_CODE = 'StrongProdSecret!2026';

    const logRes = await request(app)
      .post('/api/log-visit')
      .set('X-Forwarded-For', '102.38.200.55')
      .set('User-Agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile Safari')
      .send({ action: 'scan_medicine', details: 'Panadol 500mg' });

    expect(logRes.status).toBe(200);
    expect(logRes.body.success).toBe(true);

    const adminRes = await request(app)
      .post('/api/admin/visitor-logs')
      .set('X-Forwarded-For', '10.0.0.14')
      .send({ adminCode: 'StrongProdSecret!2026' });

    expect(adminRes.status).toBe(200);
    expect(Array.isArray(adminRes.body.recentVisitors)).toBe(true);
    expect(adminRes.body.recentVisitors.length).toBeGreaterThan(0);

    const latest = adminRes.body.recentVisitors[0];
    expect(latest.ip).toBe('102.38.x.x');
    expect(latest.ip).not.toContain('200.55');
    expect(latest.details).toBe('Panadol 500mg');
    expect(adminRes.body.onlineNow).toBeGreaterThanOrEqual(1);
  });
});
