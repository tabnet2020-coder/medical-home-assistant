import { Router, Request, Response } from 'express';
import {
  Medicine,
  ActiveIngredient,
  PatientHealthCondition,
} from '../../src/types.ts';
import { aiRateLimiter } from '../middleware/security.ts';
import {
  activeIngredientsList,
  medicinesList,
  normalizeStr,
} from '../repositories/medicalRepository.ts';
import { callGeminiVision, callGeminiText } from '../services/geminiService.ts';
import { computePersonalSafetyAlerts } from '../services/clinicalSafetyService.ts';

const router = Router();

// ----------------------------------------------------
// 1. Analyze Medicine Packaging (OCR & Matching)
// ----------------------------------------------------
router.post('/api/analyze-medicine', aiRateLimiter, async (req: Request, res: Response) => {
  try {
    const imageBase64 = req.body.imageBase64 || req.body.image || req.body.base64Image;
    const mimeType = req.body.mimeType || 'image/jpeg';
    const manualQuery = req.body.manualQuery;
    const patientConditions: PatientHealthCondition[] = req.body.patientConditions || [];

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

    if (imageBase64) {
      const prompt = `
أنت صيدلي إكلينيكي خبير واستشاري علم الأدوية السريري وتعتمد على أحدث قواعد البيانات الدوائية والمكملات الغذائية العالمية المعتمدة (OpenFDA, WHO Model Formulary, BNF, Dietary Supplements Databases).
انظر إلى الصورة المرفقة واستخرج اسم الدواء التجاري (tradeName) والمادة الفعالة (activeIngredient) والشركة المصنعة (manufacturer) والتركيز (strength) والشكل الصيدلاني (dosageForm) بدقة متناهية.
إذا كانت الصورة لعلبة دواء أو شريط أو دواء ذي ألوان فاتحة أو بيضاء (مثل NosiFol أو Panadol أو Cialis أو Augmentin أو المكملات الغذائية)، دقق النظر في الحواف والنصوص الصغيرة المطبوعة ولا ترجع أبداً قيماً فارغة أو 'دواء غير محدد' إذا كان هناك أي نص مرئي.

قواعد وتوجيهات حرجة:
1. اقرأ بدقة جميع أنواع المستحضرات: أدوية بشرية، مكملات غذائية (Dietary Supplements)، أكياس بودرة قابلة للحل في الماء (Sachets)، فوار، كبسولات، أقراص، محاليل، مراهم، قطرات.
2. إذا كان المستحضر يحتوي على عدة مواد فعالة مجتمعة (Combination Product مثل NosiFol الذي يحتوي على Inositol, Folic Acid, Zinc, Betaine, Vitamins B6, B12 من إنتاج شركة Sakura Italia)، اذكر جميع المواد الفعالة بدقة ووضوح في حقل activeIngredient ولا تكتفِ بواحدة فقط.
3. فتش بدقة عن أي كتابة بخط اليد (Handwritten Notes) كتبها الصيدلي أو الطبيب بالقلم على العلبة (مثل: "كيس + نصف كوب ماء"، أو "1×2 بعد الأكل"، أو أي إرشادات). استخرجها حرفياً في حقل "handwrittenNotes" وأدمجها كذلك داخل حقل "howToTake". إذا لم توجد كتابة يدوية، اجعل قيمتها نصاً فارغاً "".
4. استخرج كل نص وكلمة تظهر على العلبة بالكامل في حقل "rawExtractedText".

المطلوب إخراج النتيجة بصيغة JSON فقط بهذه الحقول المحددة:
{
  "tradeName": "الاسم التجاري المكتوب على العلبة تماماً كما يظهر (مثلاً: NosiFol, Tyra, Panadol, Cialis, Augmentin, Congestal, Concor, Glucophage, إلخ)",
  "activeIngredient": "المادة الفعالة أو المواد الفعالة المركبة كاملة بدقة (مثل: Inositol + Folic Acid + Zinc + Betaine + Vitamin B6 + Vitamin B12, Tadalafil, Paracetamol, إلخ)",
  "manufacturer": "اسم الشركة المصنعة المكتوب أو شعارها (مثل: Sakura Italia, Dar Aldawa, GlaxoSmithKline, Novartis, Pfizer, Sanofi, EIPICO, إلخ)",
  "strength": "تركيز الجرعة أو محتوى العلبة (مثل: 30 Sachets of 5.5g, 20 mg, 500 mg, 1 g, 400 mg, 10 mg, 50mg/5ml)",
  "dosageForm": "الشكل الصيدلاني (أكياس فوارة للحل في الماء Sachets, أقراص مغلفة, كبسولات, شراب, إلخ)",
  "confidenceScore": 95,
  "textClarity": "high",
  "elderlyFriendlySummary": "ملخص مبسط جداً ومطمئن باللغة العربية الواضحة (سطرين كحد أقصى) موجه لكبير السن أو عائلته يشرح ما هو الدواء ولماذا يستخدم بلغة فصيحة وسهلة جداً ومطمئنة",
  "howToTake": "طريقة وتوقيت الاستخدام الدقيق والمناسب للمريض بما في ذلك طريقة التحضير إن كان كيساً يذاب في ماء أو شراباً",
  "sideEffects": ["أثر جانبي 1", "أثر جانبي 2"],
  "safetyWarnings": ["تحذير وملاحظة سلامة 1", "تحذير 2"],
  "commercialAlternatives": ["اسم بديل تجاري 1", "اسم بديل تجاري 2", "اسم بديل تجاري 3"],
  "rawExtractedText": "كافة النصوص والكلمات الإنجليزية والعربية المقروءة من العلبة بما فيها أي نصوص صغيرة أو كتابات يدوية",
  "drugClass": "الفئة والتصنيف العلاجي الدقيق باللغة العربية",
  "mechanismOfAction": "شرح علمي مبسط وعميق لآلية عمل الدواء أو المكونات داخل الجسم",
  "indications": ["داعي استعمال 1", "داعي استعمال 2", "داعي استعمال 3"],
  "drugInteractions": ["تداخل دوائي أو غذائي 1", "تداخل 2"],
  "specialPopulations": "إرشادات للحوامل والمرضعات وكبار السن وأصحاب الأمراض المزمنة",
  "storageAdvice": "شروط الحفظ والتخزين المثالية",
  "handwrittenNotes": "النص الحرفي لأي كتابة يدوية بالقلم إن وجدت وإلا فارغ",
  "expiryDate": "تاريخ انتهاء الصلاحية إن وجد أو 'غير محدد على الجزء الظاهر من العلبة'"
}
`;

      try {
        const parsed = await callGeminiVision(prompt, imageBase64, mimeType);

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
        console.error('Gemini OCR error:', aiErr?.message || aiErr);
        return res.status(500).json({
          error: aiErr?.message || 'تعذر قراءة صورة العلبة عبر الذكاء الاصطناعي. يرجى التأكد من وضوح الصورة وتجربة التقاطها مرة أخرى.'
        });
      }
    } else if (manualQuery) {
      detectedTradeName = manualQuery;
      confidenceScore = 98;
      textClarity = 'high';
    }

    // Identify if detectedTradeName is missing, empty, or placeholder
    const isInvalidTrade = !detectedTradeName ||
      detectedTradeName.trim() === '' ||
      detectedTradeName.includes('غير محدد') ||
      detectedTradeName.toLowerCase().includes('unknown') ||
      detectedTradeName.toLowerCase().includes('unspecified') ||
      detectedTradeName.toLowerCase().includes('undefined');

    let matchedMed: Medicine | null | undefined = null;
    let matchedActive: ActiveIngredient | null | undefined = null;

    // A. Direct exact/substring match if tradeName is valid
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

    // B. Fuzzy Search against medicinesList using OCR text, active ingredient, and manufacturer!
    const ocrCorpus = normalizeStr(`${detectedTradeName} ${detectedActiveIngredient} ${rawOcrText} ${detectedManufacturer}`);
    if ((!matchedMed || isInvalidTrade) && ocrCorpus.length >= 2) {
      let bestScore = 0;
      let candidateMed: Medicine | null = null;

      for (const med of medicinesList) {
        let score = 0;
        const mEn = normalizeStr(med.tradeNameEn);
        const mAr = normalizeStr(med.tradeNameAr);

        // Word token / substring match for English trade name (e.g. "nosifol", "panadol", "augmentin", "concor", "glucophage")
        if (mEn && mEn.length >= 3 && ocrCorpus.includes(mEn)) {
          score += 60 + mEn.length * 2;
        }
        // Word token / substring match for Arabic trade name
        if (mAr && mAr.length >= 3 && ocrCorpus.includes(mAr)) {
          score += 60 + mAr.length * 2;
        }

        // Active ingredient match
        const activeObj = activeIngredientsList.find(a => a.id === med.activeIngredientId);
        if (activeObj) {
          const aEn = normalizeStr(activeObj.nameEn);
          const aAr = normalizeStr(activeObj.nameAr);
          if (aEn && aEn.length >= 4 && ocrCorpus.includes(aEn)) {
            score += 35;
          }
          if (aAr && aAr.length >= 4 && ocrCorpus.includes(aAr)) {
            score += 35;
          }
        }

        // Manufacturer bonus
        if (med.manufacturer) {
          const mfg = normalizeStr(med.manufacturer);
          if (mfg.length >= 4 && ocrCorpus.includes(mfg)) {
            score += 20;
          }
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

    // C. Active ingredient matching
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

    // Prepare alternatives (prioritize matching strength & dosage form, never claim blind interchangeability)
    const refStrength = normalizeStr(detectedStrength || matchedMed?.strength || '');
    const refForm = normalizeStr(detectedDosageForm || matchedMed?.dosageForm || '');
    let commercialAlternatives = matchedActive
      ? medicinesList
          .filter(m => m.activeIngredientId === matchedActive?.id && m.id !== matchedMed?.id)
          .sort((a, b) => {
            const aMatch = (refStrength && normalizeStr(a.strength) === refStrength ? 2 : 0) +
              (refForm && normalizeStr(a.dosageForm) === refForm ? 1 : 0);
            const bMatch = (refStrength && normalizeStr(b.strength) === refStrength ? 2 : 0) +
              (refForm && normalizeStr(b.dosageForm) === refForm ? 1 : 0);
            return bMatch - aMatch;
          })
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
        descriptionAr: `مستحضر يحتوي على نفس المادة الفعالة (${detectedActiveIngredient || (matchedActive ? matchedActive.nameAr : '')})؛ يرجى التحقق مع الصيدلي من تطابق التركيز والشكل الصيدلاني.`
      }));
    }

    const requiresConfirmation = confidenceScore < 80;

    // D. Final recovery of fields - never return "دواء غير محدد" if a match or text is available!
    let finalTradeName = !isInvalidTrade ? detectedTradeName : '';
    if (!finalTradeName && matchedMed) {
      finalTradeName = matchedMed.tradeNameAr + (matchedMed.tradeNameEn ? ` (${matchedMed.tradeNameEn})` : '');
    }
    if (!finalTradeName) {
      finalTradeName = 'دواء غير محدد';
    }

    let finalActiveIngredient = detectedActiveIngredient;
    if ((!finalActiveIngredient || finalActiveIngredient.includes('غير محدد')) && matchedActive) {
      finalActiveIngredient = `${matchedActive.nameAr} (${matchedActive.nameEn})`;
    }
    if (!finalActiveIngredient) {
      finalActiveIngredient = 'غير محدد بدقة';
    }

    let finalManufacturer = detectedManufacturer;
    if ((!finalManufacturer || finalManufacturer.includes('غير محدد')) && matchedMed) {
      finalManufacturer = matchedMed.manufacturer;
    }
    if (!finalManufacturer) {
      finalManufacturer = 'غير محدد';
    }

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

    return res.json({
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
    });
  } catch (error: any) {
    console.error('Error analyzing medicine:', error);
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

    // Graceful fallback response instead of failing with 500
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
      indicationsSummary: fallbackActive ? fallbackActive.indications : (fallbackMed ? ['يرجى مراجعة الصيدلي للتحقق من دواعي الاستعمال.'] : ['تعذر استخراج دواعي الاستعمال تلقائياً من الخادم، يرجى استشارة الصيدلي.']),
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
// 2. Barcode Search & Medicine Matching
// ----------------------------------------------------
router.post('/api/search-barcode', aiRateLimiter, async (req: Request, res: Response) => {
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

      return res.json({
        detectedTradeName: matchedMed.tradeNameAr + (matchedMed.tradeNameEn ? ` (${matchedMed.tradeNameEn})` : ''),
        detectedActiveIngredient: active ? `${active.nameAr} (${active.nameEn})` : 'غير محدد بدقة',
        detectedManufacturer: matchedMed.manufacturer,
        detectedStrength: matchedMed.strength,
        detectedDosageForm: matchedMed.dosageForm,
        drugClass: active?.drugClass,
        mechanismOfAction: undefined,
        drugInteractions: undefined,
        specialPopulations: undefined,
        storageAdvice: undefined,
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
      const prompt = `
أنت صيدلي إكلينيكي خبير. ابحث في قواعد بيانات الأدوية العالمية والمحلية (OpenFDA, GS1, EAN/UPC Database) عن الدواء صاحب الباركود: "${rawBarcode}".
المطلوب إخراج النتيجة بتنسيق JSON حصراً:
{
  "tradeName": "الاسم التجاري للدواء إن وجد",
  "activeIngredient": "المادة الفعالة",
  "manufacturer": "الشركة المصنعة",
  "strength": "التركيز",
  "dosageForm": "الشكل الصيدلاني",
  "indications": ["دواعي الاستعمال"],
  "sideEffects": ["الآثار الجانبية"],
  "safetyWarnings": ["تحذيرات السلامة"],
  "howToTake": "طريقة الاستخدام",
  "elderlyFriendlySummary": "ملخص مبسط"
}
`;
      const parsed = await callGeminiText(prompt);

      const personalSafetyAlerts = computePersonalSafetyAlerts(
        patientConditions,
        parsed?.tradeName || '',
        parsed?.activeIngredient || ''
      );

      return res.json({
        detectedTradeName: parsed?.tradeName || `دواء غير مؤكد بباركود (${rawBarcode})`,
        detectedActiveIngredient: parsed?.activeIngredient || 'غير متوفر بدقة — يرجى التحقق من العلبة',
        detectedManufacturer: parsed?.manufacturer || 'غير محدد',
        detectedStrength: parsed?.strength || '',
        detectedDosageForm: parsed?.dosageForm || '',
        confidenceScore: 55,
        textClarity: 'low',
        rawOcrText: `Barcode: ${rawBarcode}`,
        matchedMedicine: null,
        activeIngredientData: null,
        commercialAlternatives: [],
        indicationsSummary: Array.isArray(parsed?.indications) && parsed.indications.length > 0
          ? parsed.indications
          : ['هذا الباركود غير مسجل في القاعدة المحلية؛ يرجى تصوير واجهة العلبة أو مراجعة الصيدلي للتحقق.'],
        sideEffectsSummary: Array.isArray(parsed?.sideEffects) ? parsed.sideEffects : [],
        safetyWarnings: [
          'تنبيه أمان: لم يُعثر على هذا الباركود في القاعدة المحلية المعتمدة؛ النتائج التالية تقديرية وتستلزم مطابقتها مع العلبة أو الصيدلي.',
          ...(Array.isArray(parsed?.safetyWarnings) ? parsed.safetyWarnings : [])
        ],
        personalSafetyAlerts: personalSafetyAlerts.length > 0 ? personalSafetyAlerts : undefined,
        elderlyFriendlySummary: parsed?.elderlyFriendlySummary || 'لم نجد هذا الباركود في قائمتنا المحلية، يُفضل تصوير واجهة علبة الدواء أو سؤال الصيدلي للتأكد.',
        howToTake: parsed?.howToTake || 'يرجى التحقق من الجرعة وطريقة الاستخدام مع الصيدلي.',
        expiryDate: 'غير محدد بالباركود',
        requiresConfirmation: true,
        timestamp: new Date().toISOString()
      });
    } catch {
      return res.status(404).json({
        error: `لم يتم العثور على دواء مسجل برقم الباركود: ${rawBarcode}. يمكنك تصوير علبة الدواء مباشرة بالكاميرا.`
      });
    }
  } catch (err: any) {
    return res.status(500).json({ error: 'حدث خطأ أثناء البحث بالباركود' });
  }
});

export default router;
