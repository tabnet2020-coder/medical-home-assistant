import { Router, Request, Response } from 'express';
import { DrugInteractionDetail } from '../../src/types.ts';
import { aiRateLimiter } from '../middleware/security.ts';
import {
  activeIngredientsList,
  medicinesList,
  normalizeStr,
} from '../repositories/medicalRepository.ts';
import { callGeminiVision, callGeminiText } from '../services/geminiService.ts';
import {
  detectLocalDuplicateIngredients,
  checkDeterministicInteractions,
} from '../services/clinicalSafetyService.ts';

const router = Router();

function mergeInteractions(
  deterministic: DrugInteractionDetail[],
  aiInteractions: DrugInteractionDetail[] = []
): DrugInteractionDetail[] {
  const merged: DrugInteractionDetail[] = [...deterministic];
  const pairKey = (a: string, b: string) =>
    [normalizeStr(a), normalizeStr(b)].sort().join('::');

  const existingKeys = new Set(deterministic.map(i => pairKey(i.medicineA, i.medicineB)));

  for (const item of aiInteractions) {
    if (!item?.medicineA || !item?.medicineB) continue;
    const key = pairKey(item.medicineA, item.medicineB);
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      merged.push(item);
    }
  }
  return merged;
}

router.post('/api/check-interactions', aiRateLimiter, async (req: Request, res: Response) => {
  try {
    const { medicines = [], imageBase64, mimeType = 'image/jpeg' } = req.body;

    let targetMedicines: string[] = Array.isArray(medicines)
      ? [...medicines]
          .filter(m => typeof m === 'string' && m.trim().length > 0)
          .map(m => m.trim().slice(0, 120))
          .slice(0, 20)
      : [];

    // If an image of multiple boxes was provided, scan it first
    if (imageBase64) {
      try {
        const visionPrompt = `
أنت صيدلاني خبير في التعرف البصري على الأدوية.
أمامك صورة تحتوي على علبة دواء واحدة أو عدة علب أدوية أو شرائط.
استخرج أسماء جميع الأدوية والمستحضرات الموجودة في الصورة بدقة متناهية:
أرجع JSON بالصيغة التالية فقط:
{
  "detectedMedicines": [
    { "name": "اسم الدواء التجاري بالإنجليزية والعربية", "activeIngredient": "المادة الفعالة" }
  ]
}
`;
        const visionData = await callGeminiVision(visionPrompt, imageBase64, mimeType);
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

    // Identify local ingredients if matched
    const matchedIngredients: { medicine: string; ingredient: string }[] = [];
    for (const medName of targetMedicines) {
      const norm = normalizeStr(medName);
      const found = medicinesList.find(
        m => normalizeStr(m.tradeNameAr).includes(norm) || normalizeStr(m.tradeNameEn).includes(norm)
      );
      if (found) {
        const act = activeIngredientsList.find(a => a.id === found.activeIngredientId);
        if (act) {
          matchedIngredients.push({ medicine: medName, ingredient: act.nameAr + ' (' + act.nameEn + ')' });
        }
      }
    }

    // Always run deterministic safety rules BEFORE AI so critical interactions are never missed
    const localDuplicates = detectLocalDuplicateIngredients(matchedIngredients);
    const localInteractions = checkDeterministicInteractions(targetMedicines, matchedIngredients);
    const hasSevereLocal = localInteractions.some(i => i.severity === 'severe') || localDuplicates.length > 0;
    const hasModerateLocal = localInteractions.some(i => i.severity === 'moderate');

    const interactionPrompt = `
أنت استشاري علم الأدوية السريري وطبيب صيدلاني خبير في سلامة المرضى وتداخلات الأدوية (Clinical Drug-Drug Interaction Specialist).
المطلوب فحص قائمة الأدوية التالية بدقة فائقة:
الأدوية المفحوصة: ${JSON.stringify(targetMedicines)}
${matchedIngredients.length > 0 ? `المواد الفعالة المعروفة من القاعدة المحلية: ${JSON.stringify(matchedIngredients)}` : ''}

المهام الحاسمة المطلوبة:
1. الكشف عن المواد الفعالة المتطابقة أو المتشابهة (Duplicate Active Ingredient): فحص إذا كان المريض يأخذ نفس المادة الفعالة في مستحضرين مختلفين (مثلاً باراسيتامول في بنادول وكونجستال، أو مادتين من نفس عائلة مضادات الالتهاب NSAIDs)، مما قد يسبب تسمماً أو جرعة زائدة (Overdose).
2. فحص التداخلات الدوائية المتبادلة (Drug-Drug Interactions): تحديد خطورة التداخل (severe خطير / moderate متوسط / mild طفيف / none لا يوجد) مع شرح التأثير والنصيحة الطبية.
3. تقييم السلامة الإجمالي (safetyStatus):
   - "DANGER": إذا كان هناك تعارض خطير مهدد للحياة أو تكرار مباشر لنفس المادة الفعالة بجرعات سامة.
   - "CAUTION": إذا كان هناك تداخل متوسط يتطلب فصلاً زمنياً أو تعديل جرعة أو استشارة الطبيب.
   - "SAFE": إذا كانت الأدوية آمنة معاً ولا يوجد بينها تعارض دوائي معتبر.
4. جدول يومي مقترح (dailySchedule): تنظيم مواعيد تناول هذه الأدوية على مدار اليوم (الصباح، الظهيرة/بعد الغداء، المساء، قبل النوم) لضمان أقصى فاعلية وتجنب التداخلات الهضمية.
5. ملخص موجه لكبار السن (elderlySummaryAr): كلام واضح جداً، مطمئن ومختصر بلهجة محترمة ولطيفة وبدون مصطلحات معقدة، يسهل قراءته بالصوت للمسن.

أرجع النتيجة بصيغة JSON حصراً على هذا النحو:
{
  "safetyStatus": "SAFE" | "CAUTION" | "DANGER",
  "summaryAr": "ملخص سريري متكامل لحالة أمان هذه الأدوية معاً",
  "duplicateIngredients": [
    {
      "ingredient": "اسم المادة المكررة",
      "medicines": ["اسم الدواء 1", "اسم الدواء 2"],
      "warningAr": "تحذير تفصيلي من خطر الجرعة الزائدة"
    }
  ],
  "interactions": [
    {
      "medicineA": "الدواء الأول",
      "medicineB": "الدواء الثاني",
      "severity": "severe" | "moderate" | "mild" | "none",
      "effectAr": "شرح ما يحدث عند تناولهما معاً",
      "recommendationAr": "نصيحة الصيدلي العملية"
    }
  ],
  "dailySchedule": [
    {
      "timeOfDay": "morning",
      "timeLabelAr": "الصباح (بعد الإفطار)",
      "medicines": [
        { "name": "اسم الدواء", "instructionAr": "مع كوب ماء كامل" }
      ]
    },
    {
      "timeOfDay": "noon",
      "timeLabelAr": "الظهيرة (بعد الغداء)",
      "medicines": []
    },
    {
      "timeOfDay": "evening",
      "timeLabelAr": "المساء (بعد العشاء)",
      "medicines": []
    },
    {
      "timeOfDay": "bedtime",
      "timeLabelAr": "قبل النوم",
      "medicines": []
    }
  ],
  "elderlySummaryAr": "ملخص صوتي لطيف ومبسط لكبار السن يشرح لهم كيف يأخذون الأدوية بأمان",
  "confidenceScore": 95
}
`;

    let result: any;
    let usedFallback = false;

    try {
      result = await callGeminiText(interactionPrompt);
    } catch (aiErr) {
      usedFallback = true;
      console.error('Gemini call failed for interactions, using deterministic clinical fallback:', aiErr);

      const fallbackStatus = hasSevereLocal ? 'DANGER' : 'CAUTION';
      const fallbackSummary = hasSevereLocal
        ? 'تم رصد تعارض دوائي خطير أو تكرار في المادة الفعالة عبر قاعدة السلامة المحلية. يرجى عدم الجمع بين هذه الأدوية ومراجعة الطبيب أو الصيدلي فوراً.'
        : hasModerateLocal
          ? 'تم رصد تداخل دوائي متوسط عبر قاعدة السلامة المحلية (بينما تعذر الفحص الكامل بالذكاء الاصطناعي). يرجى مراجعة الصيدلي أو الطبيب قبل الجمع بين هذه الأدوية.'
          : `تعذر إتمام فحص التداخلات الدوائية الكامل آلياً في الوقت الحالي للأدوية (${targetMedicines.join('، ')}). لا تعتمد على الفصل الزمني وحده، ويُرجى استشارة الصيدلي أو الطبيب للتحقق من أمان الجمع بينها.`;

      result = {
        safetyStatus: fallbackStatus,
        summaryAr: fallbackSummary,
        duplicateIngredients: localDuplicates,
        interactions: localInteractions,
        dailySchedule: [],
        elderlySummaryAr: hasSevereLocal
          ? 'يا والدي الكريم، تم اكتشاف تعارض مهم بين هذه الأدوية؛ من فضلك لا تتناولها معاً قبل مراجعة الطبيب أو الصيدلي فوراً.'
          : 'يا والدي الكريم، تعذر على النظام إتمام الفحص الكامل الآن. من فضلك اعرض علب الأدوية على الصيدلي أو الطبيب للتأكد من أمان تناولها معاً قبل أخذ أي جرعة جديدة.',
        confidenceScore: 0,
        serverFallbackUsed: true,
      };
    }

    // Merge deterministic rules so AI can NEVER hide or downgrade a known severe/moderate interaction
    const mergedDuplicates = Array.isArray(result.duplicateIngredients) && result.duplicateIngredients.length > 0
      ? result.duplicateIngredients
      : localDuplicates;

    const mergedInteractions = mergeInteractions(
      localInteractions,
      Array.isArray(result.interactions) ? result.interactions : []
    );

    let finalSafetyStatus: 'SAFE' | 'CAUTION' | 'DANGER' = result.safetyStatus || 'SAFE';
    if (hasSevereLocal) {
      finalSafetyStatus = 'DANGER';
    } else if (hasModerateLocal && finalSafetyStatus === 'SAFE') {
      finalSafetyStatus = 'CAUTION';
    }

    return res.json({
      medicinesChecked: targetMedicines,
      safetyStatus: finalSafetyStatus,
      summaryAr: result.summaryAr || 'تم تحليل التفاعلات الدوائية بنجاح.',
      duplicateIngredients: mergedDuplicates,
      interactions: mergedInteractions,
      dailySchedule: result.dailySchedule || [],
      elderlySummaryAr: result.elderlySummaryAr || '',
      confidenceScore: typeof result.confidenceScore === 'number' ? result.confidenceScore : 90,
      serverFallbackUsed: usedFallback || Boolean(result.serverFallbackUsed),
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('Error checking drug interactions:', error);
    return res.status(500).json({ error: error.message || 'حدث خطأ أثناء فحص تعارض الأدوية.' });
  }
});

export default router;
