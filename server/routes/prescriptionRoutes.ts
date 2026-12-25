import { Router, Request, Response } from 'express';
import { aiRateLimiter } from '../middleware/security.ts';
import { callGeminiVision } from '../services/geminiService.ts';

const router = Router();

router.post('/api/analyze-prescription', aiRateLimiter, async (req: Request, res: Response) => {
  try {
    const imageBase64 = req.body.imageBase64 || req.body.image || req.body.base64Image;
    const mimeType = req.body.mimeType || 'image/jpeg';

    if (!imageBase64) {
      return res.status(400).json({ error: 'يرجى تزويد صورة الروشتة الطبية.' });
    }

    const prompt = `
أنت صيدلي إكلينيكي خبير في قراءة الوصفات الطبية (الروشتات) المكتوبة بخط اليد والمطبوعة.
انظر إلى صورة الوصفة الطبية المرفقة واستخرج كل الأدوية المكتوبة فيها بدقة (حتى لو كان الخط يدوياً مائلاً أو مختصراً مثل: Rx Vigabatrin sachet 500mg أو Baclofen tab 10mg، وافهم اختصارات الجرعات مثل 1/2 tab، 1x1، x2، wk، وفك رموز التوقيع والطبيب ومدة العلاج).

أرجع النتيجة بصيغة JSON فقط بهذا الهيكل الدقيق:
{
  "doctorOrClinicName": "اسم الطبيب أو العيادة المذكور في الروشتة (أو 'وصفة طبية')",
  "prescriptionDate": "تاريخ الوصفة أو مدة العلاج المكتوبة (مثلاً: علاج 6 أشهر)",
  "diagnosisOrNotesAr": "ملاحظات عامة أو مدة العلاج المكتوبة في الروشتة",
  "overallConfidence": 92,
  "elderlySummaryAr": "ملخص صوتي واضح ومطمئن باللغة العربية يشرح للمريض أو عائلته الأدوية الموجودة في الروشتة وطريقة أخذ كل دواء منها بالتفصيل",
  "items": [
    {
      "id": "med-1",
      "extractedName": "الاسم الإنجليزي للدواء والتركيز كما في الروشتة (مثال: Vigabatrin 500 mg Sachet)",
      "arabicName": "اسم الدواء بالعربية (مثال: فيجاباترين 500 مجم أكياس)",
      "activeIngredient": "المادة الفعالة العلمية",
      "strength": "التركيز (مثال: 500 mg)",
      "dosageFormAr": "الشكل الصيدلاني (أكياس / أقراص / شراب / كبسولات / حقن)",
      "dosageAndFrequencyAr": "الجرعة وطريقة الاستخدام بالتفصيل كما كتبها الطبيب في الروشتة (مثال: نصف كيس 250 مجم مرتين يومياً، أو نصف قرص 5 مجم مرة يومياً لمدة أسبوع ثم مرتين يومياً)",
      "durationAr": "مدة الاستخدام (مثال: حسب خطة الطبيب / 6 أشهر)",
      "purposeAr": "لماذا يستخدم هذا الدواء باختصار ووضوح",
      "importantWarningAr": "أهم نصيحة أو تحذير عند تناول هذا الدواء",
      "alternatives": ["اسم بديل تجاري 1", "اسم بديل تجاري 2"],
      "confidence": 90,
      "needsPharmacistVerification": false
    }
  ]
}
`;

    let result: any = null;
    let visionErrorOccurred = false;
    let visionErrorMessage = '';

    try {
      result = await callGeminiVision(prompt, imageBase64, mimeType);
    } catch (visionErr: any) {
      visionErrorOccurred = true;
      visionErrorMessage = visionErr?.message || 'Vision analysis failed';
      console.warn('Vision analysis failed for prescription, will format fallback:', visionErr);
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
    else if (result.data && Array.isArray(result.data.items)) rawItems = result.data.items;
    else if (result.data && Array.isArray(result.data.medicines)) rawItems = result.data.medicines;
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

    return res.json({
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
    });
  } catch (error: any) {
    console.error('Error analyzing prescription:', error);
    // Return a structured JSON response instead of unhandled 500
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

export default router;
