/**
 * Gemini AI Service with Strict Timeouts & Fast-Fail Protection
 * Medical Home Assistant (المساعد الطبي المنزلي)
 * Developer: Eng. Omar Al-Tabouni (المهندس عمر الطابوني)
 *
 * Place this file in: server/services/geminiService.ts
 */

import { GoogleGenAI } from '@google/genai';

const TEXT_TIMEOUT_MS = 12_000;   // 12 seconds max per text model attempt
const VISION_TIMEOUT_MS = 25_000; // 25 seconds max per vision model attempt

function getApiKey(): string {
  const raw = (
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ''
  ).trim();

  // Reject obvious placeholder values so we fail fast instead of hanging
  if (
    !raw ||
    raw === 'MY_GEMINI_API_KEY' ||
    /[\u0600-\u06FF]/.test(raw)
  ) {
    return '';
  }
  return raw;
}

export function isAiConfigured(): boolean {
  return Boolean(getApiKey());
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`انتهت مهلة الاتصال بخدمة الذكاء الاصطناعي (${label} - ${ms / 1000}s).`));
    }, ms);

    promise
      .then(val => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(err => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function isNonRetryableError(err: any): boolean {
  const status = err?.status || err?.code;
  const msg = String(err?.message || err || '').toLowerCase();
  if (status === 400 || status === 401 || status === 403) return true;
  return (
    msg.includes('api key not valid') ||
    msg.includes('api_key_invalid') ||
    msg.includes('permission_denied') ||
    msg.includes('user location is not supported') ||
    msg.includes('location is not supported') ||
    msg.includes('quota')
  );
}

/**
 * Parses Gemini JSON safely, handling code fences, braces, brackets, and array responses.
 */
export function parseGeminiJsonResponse(raw: string): any {
  let rawText = (raw || '{}').trim();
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

/**
 * Calls Gemini Vision with strict timeout, fast-fail on auth/region errors, and JSON cleanup.
 */
export async function callGeminiVision(
  prompt: string,
  imageBase64: string,
  mimeTypeFallback: string = 'image/jpeg'
): Promise<any> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('مفتاح GEMINI_API_KEY غير مضبوط أو غير صالح في ملف .env.');
  }

  let cleanBase64 = imageBase64;
  let detectedMime = mimeTypeFallback || 'image/jpeg';

  if (imageBase64.includes(';base64,')) {
    const parts = imageBase64.split(';base64,');
    detectedMime = parts[0].replace(/^data:/, '').trim() || 'image/jpeg';
    cleanBase64 = parts[1].trim();
  } else if (imageBase64.includes(',')) {
    cleanBase64 = imageBase64.split(',')[1].trim();
  }

  const ai = new GoogleGenAI({ apiKey });
  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  let lastError: any = null;

  for (const model of models) {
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
          config: {
            responseMimeType: 'application/json',
          },
        }),
        VISION_TIMEOUT_MS,
        model
      );

      return parseGeminiJsonResponse(response.text || '{}');
    } catch (err: any) {
      console.warn(`[AI Vision] Model ${model} failed:`, err?.message || err);
      lastError = err;
      if (isNonRetryableError(err)) {
        break;
      }
    }
  }

  throw lastError || new Error('تعذر معالجة الصورة عبر نماذج الذكاء الاصطناعي.');
}

/**
 * Calls Gemini for text-only queries with strict timeout and fast-fail protection.
 */
export async function callGeminiText(prompt: string): Promise<any> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('مفتاح GEMINI_API_KEY غير مضبوط أو غير صالح في ملف .env.');
  }

  const ai = new GoogleGenAI({ apiKey });
  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  let lastError: any = null;

  for (const model of models) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
          },
        }),
        TEXT_TIMEOUT_MS,
        model
      );

      return parseGeminiJsonResponse(response.text || '{}');
    } catch (err: any) {
      console.warn(`[AI Text] Model ${model} failed:`, err?.message || err);
      lastError = err;
      if (isNonRetryableError(err)) {
        break;
      }
    }
  }

  throw lastError || new Error('تعذر معالجة البيانات عبر نماذج الذكاء الاصطناعي.');
}