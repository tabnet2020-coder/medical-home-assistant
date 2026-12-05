// Structured Prompts & JSON Schemas (responseSchema) for Gemini Vision/Text API
// Optimized for high speed, minimal token bloat, and strict clinical accuracy.

export const MEDICINE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    tradeName: { type: 'STRING' },
    activeIngredient: { type: 'STRING' },
    manufacturer: { type: 'STRING' },
    strength: { type: 'STRING' },
    dosageForm: { type: 'STRING' },
    confidenceScore: { type: 'INTEGER' },
    textClarity: { type: 'STRING', enum: ['high', 'medium', 'low'] },
    elderlyFriendlySummary: { type: 'STRING' },
    howToTake: { type: 'STRING' },
    sideEffects: { type: 'ARRAY', items: { type: 'STRING' } },
    safetyWarnings: { type: 'ARRAY', items: { type: 'STRING' } },
    commercialAlternatives: { type: 'ARRAY', items: { type: 'STRING' } },
    rawExtractedText: { type: 'STRING' },
    drugClass: { type: 'STRING' },
    mechanismOfAction: { type: 'STRING' },
    indications: { type: 'ARRAY', items: { type: 'STRING' } },
    drugInteractions: { type: 'ARRAY', items: { type: 'STRING' } },
    specialPopulations: { type: 'STRING' },
    storageAdvice: { type: 'STRING' },
    handwrittenNotes: { type: 'STRING' },
    expiryDate: { type: 'STRING' }
  },
  required: [
    'tradeName',
    'activeIngredient',
    'confidenceScore',
    'textClarity',
    'elderlyFriendlySummary',
    'howToTake',
    'indications',
    'sideEffects',
    'safetyWarnings'
  ]
};

export const MEDICINE_STRUCTURED_PROMPT = `أنت صيدلي إكلينيكي خبير. اقرأ صورة علبة أو شريط الدواء أو المكمل الغذائي بدقة عالية وأرجع JSON مطابقاً للـ Schema فقط.
القواعد الصارمة:
1. استخرج الاسم التجاري (tradeName)، وجميع المواد الفعالة كاملة (activeIngredient) خاصة للمركبات (مثل NosiFol أو Augmentin)، والتركيز (strength) لمنع الخلط بين الأدوية المتشابهة (LASA).
2. اقرأ أي تعليمات مكتوبة بخط يد الصيدلي على العلبة بدقة وضعها في handwrittenNotes (أو "" إن لم توجد) وأدمج معناها في howToTake.
3. استخرج تاريخ الصلاحية (EXP) إن ظهر، وإلا اكتب "غير محدد على الجزء الظاهر من العلبة".
4. اختصر القوائم (2 إلى 4 نقاط دقيقة ومركزة) واجعل elderlyFriendlySummary سطرين واضحين ومطمئنين لكبار السن.
5. إذا كانت الصورة مهزوزة أو غير واضحة، خفّض confidenceScore تحت 75 واضبط textClarity على "low".`;

export const LAB_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    patientName: { type: 'STRING' },
    patientAge: { type: 'STRING' },
    patientGender: { type: 'STRING' },
    labName: { type: 'STRING' },
    testDate: { type: 'STRING' },
    overallSummaryAr: { type: 'STRING' },
    confidenceScore: { type: 'INTEGER' },
    tests: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          testName: { type: 'STRING' },
          testNameAr: { type: 'STRING' },
          code: { type: 'STRING' },
          category: {
            type: 'STRING',
            enum: [
              'cbc',
              'blood_sugar',
              'lipids',
              'kidney',
              'liver',
              'vitamins_hormones',
              'inflammation',
              'urine_stool',
              'coagulation',
              'other'
            ]
          },
          categoryAr: { type: 'STRING' },
          value: { type: 'STRING' },
          isNumeric: { type: 'BOOLEAN' },
          numericValue: { type: 'NUMBER', nullable: true },
          unit: { type: 'STRING' },
          referenceRangeText: { type: 'STRING' },
          minValue: { type: 'NUMBER', nullable: true },
          maxValue: { type: 'NUMBER', nullable: true },
          status: {
            type: 'STRING',
            enum: ['NORMAL', 'HIGH', 'LOW', 'CRITICAL_HIGH', 'CRITICAL_LOW']
          },
          simplifiedExplanationAr: { type: 'STRING' },
          causesOfElevation: { type: 'STRING' },
          causesOfDecrease: { type: 'STRING' },
          lifestyleAdvice: { type: 'STRING' },
          confidence: { type: 'INTEGER' }
        },
        required: [
          'testName',
          'testNameAr',
          'code',
          'category',
          'value',
          'isNumeric',
          'status',
          'simplifiedExplanationAr'
        ]
      }
    }
  },
  required: ['overallSummaryAr', 'confidenceScore', 'tests']
};

export const LAB_STRUCTURED_PROMPT = `أنت استشاري طب مختبرات دولي (WHO / IFCC / Mayo Clinic). اقرأ ورقة التحليل بدقة 100% وأرجع JSON مطابقاً للـ Schema فقط.
القواعد الصارمة:
1. استخرج جميع الفحوصات (الرقمية والوصفية مثل البول والبراز والأمصال) بدقة تامة دون الخلط بين 1 و 7 أو 5 و 6، مع احترام الفاصلة العشرية.
2. الأولوية الأولى للنطاق المرجعي المطبوع على الورقة (minValue و maxValue و referenceRangeText) وعلامات المختبر (H/L/*)، والأولوية الثانية للمعيار العالمي حسب عمر وجنس المريض ووحدة القياس.
3. للفحوصات الرقمية ضع isNumeric=true ورقماً دقيقاً في numericValue؛ وللوصفية (Negative/Positive/++/Nil) ضع isNumeric=false و numericValue=null.
4. اختصر simplifiedExplanationAr (جملة إلى جملتين واضحتين للمريض)، واذكر causesOfElevation و causesOfDecrease فقط عند الحاجة لتسريع الاستجابة.`;

export const PRESCRIPTION_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    doctorOrClinicName: { type: 'STRING' },
    clinicOrHospital: { type: 'STRING' },
    prescriptionDate: { type: 'STRING' },
    diagnosisOrNotesAr: { type: 'STRING' },
    overallConfidence: { type: 'INTEGER' },
    overallAdviceAr: { type: 'STRING' },
    elderlySummaryAr: { type: 'STRING' },
    pharmacistConfirmationAlert: { type: 'STRING' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          extractedName: { type: 'STRING' },
          arabicName: { type: 'STRING' },
          activeIngredient: { type: 'STRING' },
          strength: { type: 'STRING' },
          dosageFormAr: { type: 'STRING' },
          dosageAndFrequencyAr: { type: 'STRING' },
          frequencyAr: { type: 'STRING' },
          timingAr: { type: 'STRING' },
          durationAr: { type: 'STRING' },
          purposeAr: { type: 'STRING' },
          importantWarningAr: { type: 'STRING' },
          alternatives: { type: 'ARRAY', items: { type: 'STRING' } },
          confidence: { type: 'INTEGER' },
          needsPharmacistVerification: { type: 'BOOLEAN' }
        },
        required: [
          'extractedName',
          'arabicName',
          'dosageAndFrequencyAr',
          'needsPharmacistVerification'
        ]
      }
    }
  },
  required: ['overallConfidence', 'elderlySummaryAr', 'items']
};

export const PRESCRIPTION_STRUCTURED_PROMPT = `أنت صيدلي إكلينيكي خبير بقراءة الروشتات المكتوبة بخط اليد والمطبوعة. حلل صورة الروشتة وأرجع JSON مطابقاً للـ Schema فقط.
القواعد الصارمة:
1. استخرج كل دواء مكتوب وتركيزه (مثل 500mg / 1g / 10mg) وشكله الصيدلاني بدقة.
2. فك اختصارات الجرعات الطبية (1x3، 1/2 tab، OD، BD، TDS، PRN، PC، AC، wk) إلى تعليمات عربية واضحة ومفصلة في dosageAndFrequencyAr.
3. منع التخمين العشوائي: إذا كان خط أي دواء غير واضح بنسبة ثقة أقل من 75% ضع needsPharmacistVerification=true واذكر ذلك بوضوح في importantWarningAr.
4. اكتب elderlySummaryAr بأسلوب دافئ وواضح ومختصر يسهل قراءته صوتياً لكبار السن.`;

export const INTERACTION_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    safetyStatus: { type: 'STRING', enum: ['SAFE', 'CAUTION', 'DANGER'] },
    summaryAr: { type: 'STRING' },
    duplicateIngredients: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          ingredient: { type: 'STRING' },
          medicines: { type: 'ARRAY', items: { type: 'STRING' } },
          warningAr: { type: 'STRING' }
        },
        required: ['ingredient', 'medicines', 'warningAr']
      }
    },
    interactions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          medicineA: { type: 'STRING' },
          medicineB: { type: 'STRING' },
          severity: { type: 'STRING', enum: ['severe', 'moderate', 'mild', 'none'] },
          effectAr: { type: 'STRING' },
          recommendationAr: { type: 'STRING' }
        },
        required: ['medicineA', 'medicineB', 'severity', 'effectAr', 'recommendationAr']
      }
    },
    dailySchedule: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          timeOfDay: { type: 'STRING', enum: ['morning', 'noon', 'evening', 'bedtime'] },
          timeLabelAr: { type: 'STRING' },
          medicines: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                name: { type: 'STRING' },
                instructionAr: { type: 'STRING' }
              },
              required: ['name', 'instructionAr']
            }
          }
        },
        required: ['timeOfDay', 'timeLabelAr', 'medicines']
      }
    },
    elderlySummaryAr: { type: 'STRING' },
    confidenceScore: { type: 'INTEGER' }
  },
  required: ['safetyStatus', 'summaryAr', 'duplicateIngredients', 'interactions', 'dailySchedule', 'elderlySummaryAr']
};
