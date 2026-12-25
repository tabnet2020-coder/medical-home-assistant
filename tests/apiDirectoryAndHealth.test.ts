import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import app from '../server.ts';
import { medicinesList } from '../src/data/medicalDatabase.ts';
import * as geminiService from '../server/services/geminiService.ts';

describe('Core API Routes & Directory Endpoints', () => {
  it('GET /api/health returns service status and security headers', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.uptimeSeconds).toBe('number');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('GET /api/medicines returns full list and supports search query', async () => {
    const allRes = await request(app).get('/api/medicines');
    expect(allRes.status).toBe(200);
    expect(Array.isArray(allRes.body)).toBe(true);
    expect(allRes.body.length).toBeGreaterThan(0);

    const searchRes = await request(app).get('/api/medicines').query({ q: 'Panadol' });
    expect(searchRes.status).toBe(200);
    expect(Array.isArray(searchRes.body)).toBe(true);
    expect(searchRes.body.length).toBeGreaterThan(0);
  });

  it('GET /api/medicines/:id/alternatives returns alternatives or 404', async () => {
    const sampleMed = medicinesList[0];
    const okRes = await request(app).get(`/api/medicines/${sampleMed.id}/alternatives`);
    expect(okRes.status).toBe(200);
    expect(okRes.body.medicine.id).toBe(sampleMed.id);
    expect(Array.isArray(okRes.body.alternatives)).toBe(true);

    const notFoundRes = await request(app).get('/api/medicines/non-existent-id/alternatives');
    expect(notFoundRes.status).toBe(404);
  });

  it('GET /api/active-ingredients and GET /api/lab-references return valid arrays', async () => {
    const activeRes = await request(app).get('/api/active-ingredients');
    expect(activeRes.status).toBe(200);
    expect(Array.isArray(activeRes.body)).toBe(true);

    const labRes = await request(app).get('/api/lab-references');
    expect(labRes.status).toBe(200);
    expect(Array.isArray(labRes.body)).toBe(true);

    const cbcRes = await request(app).get('/api/lab-references').query({ category: 'cbc' });
    expect(cbcRes.status).toBe(200);
    expect(cbcRes.body.every((item: any) => item.category === 'cbc')).toBe(true);
  });

  it('POST /api/search-barcode validates input and matches local barcode with personal safety alerts', async () => {
    const badRes = await request(app).post('/api/search-barcode').send({ barcode: '' });
    expect(badRes.status).toBe(400);

    const medWithBarcode = medicinesList.find(m => m.barcode && m.activeIngredientId === 'amoxicillin_clavulanate');
    if (medWithBarcode) {
      const okRes = await request(app)
        .post('/api/search-barcode')
        .send({
          barcode: medWithBarcode.barcode,
          patientConditions: ['penicillin_allergy'],
        });

      expect(okRes.status).toBe(200);
      expect(okRes.body.matchedMedicine?.id).toBe(medWithBarcode.id);
      expect(okRes.body.personalSafetyAlerts?.length).toBeGreaterThan(0);
    }
  });

  it('POST /api/check-interactions rejects empty medicines list with 400', async () => {
    const res = await request(app)
      .post('/api/check-interactions')
      .send({ medicines: [] });

    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
  });

  it('POST /api/check-interactions escalates to DANGER via deterministic rules even if AI returns SAFE', async () => {
    vi.spyOn(geminiService, 'callGeminiText').mockResolvedValueOnce({
      safetyStatus: 'SAFE',
      summaryAr: 'لا يوجد تداخل',
      duplicateIngredients: [],
      interactions: [],
      dailySchedule: [],
      elderlySummaryAr: '',
      confidenceScore: 95,
    });

    const res = await request(app)
      .post('/api/check-interactions')
      .send({ medicines: ['Isosorbide Dinitrate', 'سياليس 20 مجم'] });

    expect(res.status).toBe(200);
    expect(res.body.safetyStatus).toBe('DANGER');
    expect(res.body.interactions.some((i: any) => i.severity === 'severe')).toBe(true);
  });

  it('POST /api/check-interactions returns deterministic severe warning when AI is unavailable', async () => {
    vi.spyOn(geminiService, 'callGeminiText').mockRejectedValueOnce(new Error('AI timeout'));

    const res = await request(app)
      .post('/api/check-interactions')
      .send({ medicines: ['ماريفان 5 مجم', 'بروفين 400'] });

    expect(res.status).toBe(200);
    expect(res.body.safetyStatus).toBe('DANGER');
    expect(res.body.serverFallbackUsed).toBe(true);
    expect(res.body.confidenceScore).toBe(0);
    expect(res.body.interactions.some((i: any) => i.severity === 'severe')).toBe(true);
  });

  it('POST /api/analyze-prescription rejects request without image with 400', async () => {
    const res = await request(app)
      .post('/api/analyze-prescription')
      .send({});

    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
  });
});
