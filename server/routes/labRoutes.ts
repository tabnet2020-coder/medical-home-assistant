import { Router, Request, Response } from 'express';
import { LabStatus, ParsedLabItem } from '../../src/types.ts';
import { aiRateLimiter } from '../middleware/security.ts';
import { labReferencesList, normalizeStr } from '../repositories/medicalRepository.ts';
import { callGeminiVision } from '../services/geminiService.ts';

const router = Router();

router.post('/api/analyze-lab', aiRateLimiter, async (req: Request, res: Response) => {
  try {
    const { imageBase64, mimeType = 'image/jpeg', preselectedTests } = req.body;

    let patientName = '';
    let patientAge = '';
    let patientGender = '';
    let labName = '';
    let testDate = '';
    let rawTests: any[] = [];
    let overallSummaryAr = '';
    let confidenceScore = 92;

    if (imageBase64) {
      const prompt = `
أنت استشاري طب المختبرات وعلم الأمراض السريري الدولي (Senior International Clinical Pathologist).
أمامك صورة لورقة تقرير معملي لتحاليل طبية صادرة من مختبر طبي.
مهمتك قراءة التقرير المخبري بأقصى دقة ممكنة واستخراج الفحوصات المقروءة بوضوح وفق المعايير السريرية العالمية (WHO, IFCC, Mayo Clinic, AACC)، مع عدم تخمين أي قيمة غير واضحة أو مطموسة وخفض درجة الثقة عند وجود غموض.

قواعد استخراج وتفسير الفحوصات:
1. استخرج بيانات المريض والتقرير:
   - patientName: اسم المريض إن وجد
   - patientAge: عمر المريض إن وجد (مثل: 35 years, 8 months, 45y)
   - patientGender: جنس المريض إن وجد (Male / Female / ذكر / أنثى)
   - labName: اسم المختبر أو المستشفى المطبوع في الترويسة
   - testDate: تاريخ إجراء التحليل المطبوع في الورقة

2. أنواع الفحوصات المقبولة (الكمية، والوصفية، والميكروسكوبية):
   - الفحوصات الرقمية الكمية (Quantitative): مثل الهيموجلوبين، السكر، الكرياتينين، الكوليسترول، إنزيمات الكبد، الهرمونات، كريات الدم.
   - الفحوصات الوصفية والشبه كمية (Qualitative / Semi-quantitative): تحاليل البول والبراز (Urine Analysis, Stool Analysis) والميكروسكوب والأمصال (Serology, Antibodies, Antigens, Cultures, H. Pylori, CRP, Widal, Pregnancy test).
   - احفظ القيمة في "value" كما هي نصاً أو رقماً (مثل: 14.2 أو "Negative" أو "Positive" أو "Non-reactive" أو "Reactive" أو "Nil" أو "Trace" أو "+" أو "++" أو "+++" أو "2-4 /HPF").
   - حدد "isNumeric": true إذا كانت القيمة رقماً صرفاً، و false إذا كانت نصية أو شبه كمية.
   - حدد "numericValue": القيمة كرقم float إذا كانت رقمية، أو null إذا كانت نصية.

3. القاعدة الذهبية لتحديد حالة النتيجة (status: "NORMAL" | "HIGH" | "LOW"):
   * الأولوية الأولى (النطاق المرجعي والعلامات المطبوعة بالورقة): اعتمد دائماً أولاً على النطاق المرجعي المطبوع في الورقة نفسها (referenceRangeText, printedMin, printedMax) ووحدة القياس المطبوعة (سواء وحدات تقليدية مثل mg/dL, g/dL أو وحدات دولية SI مثل mmol/L, umol/L, g/L, IU/L)، وعلى علامات المختبر المطبوعة بجانب النتيجة (مثل H, L, High, Low, *, Abnormal, Positive).
   * الأولوية الثانية (المعايير العالمية حسب العمر والجنس): إذا لم يكن النطاق المرجعي مطبوعاً، طبق النطاق المرجعي العالمي المعتمد (WHO / Mayo Clinic) متوافقاً تماماً مع عمر المريض وجنسه المذكورين في التقرير ووحدة القياس المحددة (لا تطبق نطاق البالغين الذكور على طفل أو أنثى!).
   * الفحوصات الوصفية والميكروسكوبية: إذا كانت النتيجة خالية من أي عدوى أو بكتيريا أو صديد (مثل: Negative, Non-reactive, Nil, Normal, Absent, صديد طبيعي 1-3) فالحالة "NORMAL". أما إذا وجدت عدوى أو خلل أو صديد مرتفع (مثل: Positive, Reactive, ++, صديد > 5) فالحالة "HIGH".

4. لكل فحص استخرج الحقول الآتية:
   - testName: اسم الفحص بالإنجليزي كما هو مطبوع في التقرير
   - testNameAr: الاسم الطبي الشائع باللغة العربية
   - code: الرمز القياسي العالمي للتحليل (مثل HGB, WBC, RBC, PLT, MCV, GLU, HBA1C, CHOL, TRIG, HDL, LDL, CREAT, UREA, ALT, AST, TSH, VITD, FERRITIN, CRP, URINE_PUS, URINE_RBC, STOOL_PARASITE, H_PYLORI, إلخ)
   - category: التصنيف الطبي (cbc, blood_sugar, lipids, kidney, liver, vitamins_hormones, inflammation, urine_stool, coagulation, other)
   - categoryAr: اسم التصنيف بالعربية (أمراض الدم، السكر والأيض، الدهون، الكلى والأملاح، الكبد، الفيتامينات والهرمونات، الالتهابات والمناعة، البول والبراز، السيولة، أخرى)
   - value: القيمة المستخرجة (رقم أو نص كما في التقرير)
   - isNumeric: boolean
   - numericValue: number أو null
   - unit: وحدة القياس كما في التقرير
   - referenceRangeText: النطاق الطبيعي المعتمد لهذا المريض المأخوذ من الورقة أولاً أو المعيار العالمي
   - minValue: الحد الأدنى الرقمي المعتمد للنطاق السليم (إن وجد)
   - maxValue: الحد الأقصى الرقمي المعتمد للنطاق السليم (إن وجد)
   - status: "NORMAL" أو "HIGH" أو "LOW"
   - simplifiedExplanationAr: تفسير طبي مفصل ومبسط جداً للمريض باللغة العربية يوضح ماذا تعني نتيجته مقارنة بالمعدل الطبيعي
   - causesOfElevation: الأسباب الطبية السريرية الشائعة للارتفاع أو النتيجة الإيجابية
   - causesOfDecrease: الأسباب الطبية السريرية الشائعة للانخفاض
   - lifestyleAdvice: نصائح عملية وغذائية موثوقة للمريض
   - confidence: نسبة الدقة من 0 إلى 100

أخرج النتيجة بصيغة JSON فقط بهذا الهيكل:
{
  "patientName": "...",
  "patientAge": "...",
  "patientGender": "...",
  "labName": "...",
  "testDate": "...",
  "overallSummaryAr": "ملخص سريري متكامل ومطمئن يشرح للمريض حالة كافة التحاليل بلغة ميسرة مع توجيهه لاستشارة الطبيب",
  "confidenceScore": 95,
  "tests": [
    {
      "testName": "Hemoglobin",
      "testNameAr": "الهيموجلوبين (خضاب الدم)",
      "code": "HGB",
      "category": "cbc",
      "categoryAr": "صورة الدم الشاملة (CBC)",
      "value": "14.5",
      "isNumeric": true,
      "numericValue": 14.5,
      "unit": "g/dL",
      "referenceRangeText": "13.0 - 17.5",
      "minValue": 13.0,
      "maxValue": 17.5,
      "status": "NORMAL",
      "simplifiedExplanationAr": "نسبة الهيموجلوبين لديك طبيعية ومثالية وتعكس قدرة ممتازة لكريات الدم على حمل الأكسجين لكافة أنسجة الجسم.",
      "causesOfElevation": "التدخين، الجفاف ونقص السوائل، الإقامة في المرتفعات.",
      "causesOfDecrease": "فقر الدم (الأنيميا)، نقص الحديد، نقص فيتامين B12، النزيف.",
      "lifestyleAdvice": "حافظ على تناول الأطعمة الغنية بالحديد وفيتامين سي لدعم تصنيع كريات الدم.",
      "confidence": 98
    }
  ]
}
`;

      try {
        const parsed = await callGeminiVision(prompt, imageBase64, mimeType);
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

      // Check database only to complement missing metadata
      const ref = labReferencesList.find(r => {
        if (normCode && normalizeStr(r.code) === normCode) return true;
        if (normName && normalizeStr(r.nameEn) === normName) return true;
        if (normName && normalizeStr(r.nameAr) === normName) return true;
        return r.aliases.some(alias => {
          const normAlias = normalizeStr(alias);
          return normName.includes(normAlias) || normAlias.includes(normName);
        });
      });

      // Priority 1: Respect the status determined from the printed reference range or global pediatric/gender context
      let status: LabStatus = 'NORMAL';
      const rawStatus = String(item.status || item.aiStatus || '').toUpperCase();
      if (rawStatus.includes('CRITICAL_HIGH') || rawStatus === 'HIGH' || rawStatus.includes('ABNORMAL')) {
        status = 'HIGH';
        highCount++;
      } else if (rawStatus.includes('CRITICAL_LOW') || rawStatus === 'LOW') {
        status = 'LOW';
        lowCount++;
      } else if (rawStatus === 'NORMAL') {
        status = 'NORMAL';
        normalCount++;
      } else if (typeof item.numericValue === 'number' && ref && (item.minValue == null || item.maxValue == null)) {
        // Fallback to database range ONLY if AI did not find/estimate a specific printed range
        if (item.numericValue < ref.minValue) {
          status = 'LOW';
          lowCount++;
        } else if (item.numericValue > ref.maxValue) {
          status = 'HIGH';
          highCount++;
        } else {
          status = 'NORMAL';
          normalCount++;
        }
      } else {
        status = 'NORMAL';
        normalCount++;
      }

      const numVal = typeof item.numericValue === 'number'
        ? item.numericValue
        : (!isNaN(parseFloat(item.value)) ? parseFloat(item.value) : null);
      const isNum = item.isNumeric !== undefined ? Boolean(item.isNumeric) : numVal !== null;

      const minVal = typeof item.minValue === 'number' ? item.minValue : (ref && isNum ? ref.minValue : null);
      const maxVal = typeof item.maxValue === 'number' ? item.maxValue : (ref && isNum ? ref.maxValue : null);

      const refRangeStr = item.referenceRangeText || (minVal !== null && maxVal !== null ? `${minVal} - ${maxVal} ${item.unit || (ref ? ref.unit : '')}` : (ref ? `${ref.minValue} - ${ref.maxValue} ${ref.unit}` : 'حسب معايير المختبر'));

      const explanation = item.simplifiedExplanationAr || (ref
        ? (status === 'LOW' ? ref.lowMeaningAr : status === 'HIGH' ? ref.highMeaningAr : ref.normalDescriptionAr)
        : `النتيجة (${item.value} ${item.unit || ''}) تعتبر ${status === 'NORMAL' ? 'ضمن المعدل الطبيعي السليم' : status === 'HIGH' ? 'أعلى من المعدل المرجعي' : 'أقل من المعدل المرجعي'} المعتمد.`);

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

    const requiresConfirmation = confidenceScore < 80;

    return res.json({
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
      requiresConfirmation,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('Error analyzing lab sheet:', error);
    return res.json({
      tests: [],
      overallSummaryAr: 'تعذر قراءة التحاليل تلقائياً من الصورة الحالية. يرجى التأكد من وضوح إضاءة الورقة أو اختيار أحد الفحوصات الجاهزة من القائمة للتعرف على دلالاتها.',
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

export default router;
