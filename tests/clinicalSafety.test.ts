import { describe, it, expect } from 'vitest';
import {
  computePersonalSafetyAlerts,
  detectLocalDuplicateIngredients,
  checkDeterministicInteractions,
} from '../server/services/clinicalSafetyService.ts';
import { normalizeStr } from '../server/repositories/medicalRepository.ts';
import {
  maskIp,
  hashIp,
  timingSafeCompare,
} from '../server/middleware/security.ts';

describe('Clinical Safety Service — Personal Profile Alerts', () => {
  it('flags critical alert for penicillin allergy on Augmentin / Amoxicillin', () => {
    const alerts = computePersonalSafetyAlerts(
      ['penicillin_allergy'],
      'أوجمنتين 1 جم',
      'Amoxicillin + Clavulanic Acid'
    );
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts[0]).toContain('البنسلين');
  });

  it('flags critical alert for NSAID allergy on Ibuprofen / Diclofenac', () => {
    const alerts = computePersonalSafetyAlerts(
      ['nsaid_allergy'],
      'بروفين 400',
      'Ibuprofen'
    );
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts[0]).toContain('NSAIDs');
  });

  it('flags hypertension alert for pseudoephedrine decongestants', () => {
    const alerts = computePersonalSafetyAlerts(
      ['hypertension'],
      'كونجستال',
      'Paracetamol + Pseudoephedrine'
    );
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts[0]).toContain('ضغط الدم');
  });

  it('flags heart disease critical alert for sildenafil / tadalafil', () => {
    const alerts = computePersonalSafetyAlerts(
      ['heart_disease'],
      'سياليس 20 مجم',
      'Tadalafil'
    );
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts[0]).toContain('نترات القلب');
  });

  it('returns empty alerts when patient has no matching conditions', () => {
    const alerts = computePersonalSafetyAlerts(
      ['penicillin_allergy'],
      'بنادول أدفانس',
      'Paracetamol'
    );
    expect(alerts).toEqual([]);
  });

  it('deterministically detects duplicate active ingredients across different brands', () => {
    const duplicates = detectLocalDuplicateIngredients([
      { medicine: 'بنادول', ingredient: 'باراسيتامول (Paracetamol)' },
      { medicine: 'أدول', ingredient: 'باراسيتامول (Paracetamol)' },
      { medicine: 'أوجمنتين', ingredient: 'أموكسيسيلين (Amoxicillin)' },
    ]);

    expect(duplicates).toHaveLength(1);
    expect(duplicates[0].ingredient).toContain('Paracetamol');
    expect(duplicates[0].medicines).toEqual(['بنادول', 'أدول']);
  });
});

describe('Clinical Safety Service — Deterministic Drug-Drug Interactions', () => {
  it('detects SEVERE interaction between Nitrates and Sildenafil/Tadalafil', () => {
    const findings = checkDeterministicInteractions(['Isosorbide Dinitrate', 'سياليس 20 مجم']);
    expect(findings.some(f => f.severity === 'severe')).toBe(true);
    expect(findings[0].effectAr).toContain('ضغط الدم');
  });

  it('detects SEVERE bleeding interaction between Warfarin and NSAIDs', () => {
    const findings = checkDeterministicInteractions(['ماريفان 5 مجم', 'بروفين 400']);
    expect(findings.some(f => f.severity === 'severe')).toBe(true);
    expect(findings[0].effectAr).toContain('النزيف');
  });

  it('detects SEVERE interaction for dual NSAID therapy (Ibuprofen + Diclofenac)', () => {
    const findings = checkDeterministicInteractions(['Brufen 400mg', 'فولتارين 50 مجم']);
    expect(findings.some(f => f.severity === 'severe')).toBe(true);
    expect(findings[0].effectAr).toContain('NSAIDs');
  });

  it('detects SEVERE hyperkalemia interaction between ACEi/ARB and Spironolactone', () => {
    const findings = checkDeterministicInteractions(['Capoten 25mg', 'ألداكتون 25 مجم']);
    expect(findings.some(f => f.severity === 'severe')).toBe(true);
    expect(findings[0].effectAr).toContain('بوتاسيوم');
  });

  it('detects SEVERE interaction between Clarithromycin and Simvastatin/Atorvastatin', () => {
    const findings = checkDeterministicInteractions(['Klacid 500mg', 'ليبيتور 20 مجم']);
    expect(findings.some(f => f.severity === 'severe')).toBe(true);
    expect(findings[0].effectAr).toContain('العضلات');
  });

  it('detects SEVERE serotonin syndrome risk between SSRIs and Tramadol', () => {
    const findings = checkDeterministicInteractions(['سيبراليكس 10 مجم', 'ترامادول 50 مجم']);
    expect(findings.some(f => f.severity === 'severe')).toBe(true);
    expect(findings[0].effectAr).toContain('السيروتونين');
  });

  it('detects MODERATE interaction between Clopidogrel and Omeprazole', () => {
    const findings = checkDeterministicInteractions(['Plavix 75mg', 'نيكسيوم 40 مجم']);
    expect(findings.some(f => f.severity === 'moderate')).toBe(true);
    expect(findings[0].recommendationAr).toContain('بانتوبرازول');
  });

  it('detects MODERATE chelation interaction between Ciprofloxacin and Calcium/Iron', () => {
    const findings = checkDeterministicInteractions(['سيبروفلوكساسين 500', 'كالسيوم 600 مجم']);
    expect(findings.some(f => f.severity === 'moderate')).toBe(true);
    expect(findings[0].effectAr).toContain('امتصاص');
  });

  it('detects MODERATE interaction between Corticosteroids and NSAIDs', () => {
    const findings = checkDeterministicInteractions(['بريدنيزولون 5 مجم', 'كتافلام 50 مجم']);
    expect(findings.some(f => f.severity === 'moderate')).toBe(true);
    expect(findings[0].effectAr).toContain('المعدة');
  });

  it('returns empty list for safe unrelated pairs (Paracetamol + Vitamin D)', () => {
    const findings = checkDeterministicInteractions(['بنادول 500 مجم', 'فيتامين د 1000']);
    expect(findings).toEqual([]);
  });
});

describe('Security & Normalization Utilities', () => {
  it('normalizes Arabic diacritics and letter variants consistently', () => {
    expect(normalizeStr('أوجمنتين')).toBe(normalizeStr('اوجمنتين'));
    expect(normalizeStr('حساسية')).toBe(normalizeStr('حساسيه'));
  });

  it('masks IPv4 and IPv6 addresses to protect visitor privacy', () => {
    expect(maskIp('102.38.145.99')).toBe('102.38.x.x');
    expect(maskIp('::ffff:41.208.12.5')).toBe('41.208.x.x');
    expect(maskIp('2001:db8:85a3::8a2e:370:7334')).toBe('2001:db8:xxxx');
  });

  it('hashes IP consistently without exposing raw IP', () => {
    const hashed = hashIp('102.38.145.99');
    expect(hashed).toHaveLength(16);
    expect(hashed).not.toContain('102.38');
    expect(hashed).toBe(hashIp('102.38.145.99'));
  });

  it('compares secrets safely using constant-time comparison', () => {
    expect(timingSafeCompare('SecretCode#2026', 'SecretCode#2026')).toBe(true);
    expect(timingSafeCompare('SecretCode#2026', 'WrongCode')).toBe(false);
    expect(timingSafeCompare('short', 'longer-secret')).toBe(false);
  });
});
