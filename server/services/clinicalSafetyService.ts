import {
  PatientHealthCondition,
  DuplicateIngredientAlert,
  DrugInteractionDetail,
} from '../../src/types.ts';
import { normalizeStr } from '../repositories/medicalRepository.ts';

/**
 * Evaluates clinical personal safety warnings against the patient's health profile.
 */
export function computePersonalSafetyAlerts(
  conditions: PatientHealthCondition[] = [],
  medName: string = '',
  activeName: string = '',
  drugClass: string = '',
  notes: string = ''
): string[] {
  if (!conditions || conditions.length === 0) return [];
  const alerts: string[] = [];
  const text = `${medName} ${activeName} ${drugClass} ${notes}`.toLowerCase();

  for (const cond of conditions) {
    if (cond === 'penicillin_allergy') {
      if (
        text.includes('amoxicillin') ||
        text.includes('أموكسيسيلين') ||
        text.includes('augmentin') ||
        text.includes('أوجمنتين') ||
        text.includes('penicillin') ||
        text.includes('بنسلين') ||
        text.includes('ampicillin') ||
        text.includes('أمبيسيلين') ||
        text.includes('clavulanic') ||
        text.includes('كلافولانيك')
      ) {
        alerts.push('🚨 تحذير حرج لملفك الصحي: يحتوي هذا الدواء على البنسلين أو مشتقاته؛ يمنع تناوله لتجنب الحساسية المفرطة والصدمة التأقية.');
      }
    }
    if (cond === 'nsaid_allergy') {
      if (
        text.includes('ibuprofen') ||
        text.includes('إيبوبروفين') ||
        text.includes('diclofenac') ||
        text.includes('ديكلوفيناك') ||
        text.includes('aspirin') ||
        text.includes('أسبرين') ||
        text.includes('brufen') ||
        text.includes('بروفين') ||
        text.includes('voltaren') ||
        text.includes('فولتارين') ||
        text.includes('ketoprofen') ||
        text.includes('كيتوبروفين') ||
        text.includes('nsaid') ||
        text.includes('مضادات الالتهاب غير الستيرويدية')
      ) {
        alerts.push('🚨 تحذير حرج لملفك الصحي: هذا الدواء مسكن ومضاد للالتهاب من عائلة (NSAIDs) وقد يسبب لك تحسساً حاداً أو تهيجاً ونزيفاً في المعدة.');
      }
    }
    if (cond === 'hypertension') {
      if (
        text.includes('pseudoephedrine') ||
        text.includes('سودوإيفيدرين') ||
        text.includes('congestal') ||
        text.includes('كونجستال') ||
        text.includes('phenylephrine') ||
        text.includes('فينيل إفرين') ||
        text.includes('ibuprofen') ||
        text.includes('إيبوبروفين') ||
        text.includes('diclofenac') ||
        text.includes('ديكلوفيناك')
      ) {
        alerts.push('⚠️ تنبيه ارتفاع ضغط الدم: يحتوي المستحضر على مواد قد تسبب انقباض الأوعية أو احتباس السوائل ورفع ضغط الدم الشرياني.');
      }
    }
    if (cond === 'kidney') {
      if (
        text.includes('ibuprofen') ||
        text.includes('diclofenac') ||
        text.includes('nsaid') ||
        text.includes('gentamicin') ||
        text.includes('amikacin')
      ) {
        alerts.push('⚠️ تنبيه اعتلال الكلى: مضادات الالتهاب NSAIDs تؤثر سلباً على التروية الكلوية وتزيد من خطر القصور الكلوي الحاد.');
      }
    }
    if (cond === 'diabetes') {
      if (
        text.includes('syrup') ||
        text.includes('شراب') ||
        text.includes('dexamethasone') ||
        text.includes('prednisolone') ||
        text.includes('cortisone') ||
        text.includes('كورتيزون')
      ) {
        alerts.push('⚠️ تنبيه مرضى السكري: راجع المحتوى السكري للشراب أو تأثير الكورتيزون على رفع سكر الدم.');
      }
    }
    if (cond === 'pregnancy') {
      if (
        text.includes('contraindicated') ||
        text.includes('تجنب في الحمل') ||
        text.includes('isotretinoin') ||
        text.includes('warfarin') ||
        text.includes('doxycycline') ||
        text.includes('nsaid') ||
        text.includes('aspirin')
      ) {
        alerts.push('⚠️ تنبيه الحمل والرضاعة: غير مصرح به أو قد يشكل خطورة على الجنين؛ استشيري طبيب التوليد فوراً قبل أي جرعة.');
      }
    }
    if (cond === 'heart_disease') {
      if (
        text.includes('tadalafil') ||
        text.includes('sildenafil') ||
        text.includes('cialis') ||
        text.includes('سياليس') ||
        text.includes('viagra') ||
        text.includes('فياجرا')
      ) {
        alerts.push('🚨 تحذير حرج لمرضى القلب: يمنع منعاً باتاً تناول هذا الدواء بالتزامن مع أدوية نترات القلب الموسعة للشرايين لتفادي هبوط الضغط المميت.');
      }
    }
  }

  return alerts;
}

/**
 * Deterministically detects duplicate active ingredients from locally matched medicines.
 */
export function detectLocalDuplicateIngredients(
  matchedIngredients: { medicine: string; ingredient: string }[]
): DuplicateIngredientAlert[] {
  const ingredientMap = new Map<string, string[]>();
  for (const item of matchedIngredients) {
    const list = ingredientMap.get(item.ingredient) || [];
    list.push(item.medicine);
    ingredientMap.set(item.ingredient, list);
  }

  return Array.from(ingredientMap.entries())
    .filter(([, meds]) => meds.length > 1)
    .map(([ingredient, meds]) => ({
      ingredient,
      medicines: meds,
      warningAr: `تحذير: الأدوية (${meds.join('، ')}) تحتوي على نفس المادة الفعالة (${ingredient}) مما قد يسبب جرعة زائدة. لا تجمع بينها قبل استشارة الطبيب أو الصيدلي.`,
    }));
}

// ------------------------------------------------------------------
// Deterministic Local Drug-Drug Interaction (DDI) Safety Rules
// ------------------------------------------------------------------
interface DeterministicInteractionRule {
  id: string;
  severity: 'severe' | 'moderate';
  groupA: string[];
  groupB: string[];
  allowSameGroupPair?: boolean;
  effectAr: string;
  recommendationAr: string;
}

const NSAID_KEYWORDS = [
  'ibuprofen', 'إيبوبروفين', 'ايبوبروفين', 'brufen', 'بروفين',
  'diclofenac', 'ديكلوفيناك', 'voltaren', 'فولتارين', 'cataflam', 'كتافلام',
  'ketoprofen', 'كيتوبروفين', 'naproxen', 'نابروكسين',
  'meloxicam', 'ميلوكسيكام', 'celecoxib', 'سيليكوكسيب',
  'aspirin', 'أسبرين', 'اسبرين', 'nsaid',
];

const DETERMINISTIC_DDI_RULES: DeterministicInteractionRule[] = [
  {
    id: 'nitrates_pde5',
    severity: 'severe',
    groupA: ['nitroglycerin', 'نيتروجليسرين', 'isosorbide', 'أيزوسوربيد', 'ايزوسوربيد', 'dinitra', 'دينيترا', 'nitrate', 'نترات'],
    groupB: ['sildenafil', 'سيلدينافيل', 'viagra', 'فياجرا', 'tadalafil', 'تادالافيل', 'cialis', 'سياليس', 'vardenafil', 'فاردينافيل'],
    effectAr: 'تداخل خطير جداً: يسبب الجمع بين نترات القلب ومثبطات PDE5 هبوطاً حاداً ومهدداً للحياة في ضغط الدم الشرياني.',
    recommendationAr: 'يُمنع الجمع بين هذين الدواءين منعاً باتاً؛ راجع طبيب القلب فوراً ولا تتناولهما معاً.',
  },
  {
    id: 'warfarin_nsaids',
    severity: 'severe',
    groupA: ['warfarin', 'وارفارين', 'marevan', 'ماريفان', 'coumadin', 'كومادين'],
    groupB: NSAID_KEYWORDS,
    effectAr: 'تداخل خطير: يزيد الجمع بين مسيلات الدم (الوارفارين) ومضادات الالتهاب المسكنة (NSAIDs/الأسبرين) من خطر النزيف الحاد خاصة النزيف الهضمي.',
    recommendationAr: 'تجنب الجمع بينهما واستشر الطبيب فوراً لاختيار مسكن آمن ومراقبة سيولة الدم (INR).',
  },
  {
    id: 'warfarin_metronidazole',
    severity: 'severe',
    groupA: ['warfarin', 'وارفارين', 'marevan', 'ماريفان', 'coumadin', 'كومادين'],
    groupB: ['metronidazole', 'ميترونيدازول', 'flagyl', 'فلاجيل'],
    effectAr: 'تداخل خطير: يرفع الميترونيدازول تأثير الوارفارين في الدم مما يضاعف خطر النزيف.',
    recommendationAr: 'يتطلب إشرافاً طبياً فورياً لمراقبة تحليل INR وتعديل الجرعة أو استبدال المضاد الحيوي.',
  },
  {
    id: 'dual_nsaids',
    severity: 'severe',
    groupA: NSAID_KEYWORDS,
    groupB: NSAID_KEYWORDS,
    allowSameGroupPair: true,
    effectAr: 'تكرار فئة دوائية خطير: تناول أكثر من مسكن من عائلة مضادات الالتهاب غير الستيرويدية (NSAIDs) معاً يضاعف خطر قرحة ونزيف المعدة والقصور الكلوي الحاد دون فائدة علاجية إضافية.',
    recommendationAr: 'لا تجمع بين مسكنين من عائلة NSAIDs في نفس الوقت؛ استشر الصيدلي أو الطبيب للاكتفاء بدواء واحد مناسب.',
  },
  {
    id: 'ace_arb_potassium_sparing',
    severity: 'severe',
    groupA: ['lisinopril', 'ليسينوبريل', 'enalapril', 'إنالابريل', 'انالابريل', 'ramipril', 'راميبريل', 'captopril', 'كابتوبريل', 'capoten', 'كابوتين', 'losartan', 'لوسارتان', 'valsartan', 'فالسارتان', 'diovan', 'ديوفان', 'candesartan', 'كانديسارتان'],
    groupB: ['spironolactone', 'سبيرونولاكتون', 'aldactone', 'ألداكتون', 'الداكتون', 'amiloride', 'أميلوريد', 'potassium', 'بوتاسيوم'],
    effectAr: 'تداخل خطير: الجمع بين أدوية الضغط (ACEi/ARB) ومدرات البول الحافظة للبوتاسيوم أو مكملات البوتاسيوم قد يسبب ارتفاعاً خطيراً في بوتاسيوم الدم واضطراب نظم القلب.',
    recommendationAr: 'لا تجمع بينهما إلا تحت إشراف الطبيب المباشر مع فحص دوري لمستوى البوتاسيوم ووظائف الكلى.',
  },
  {
    id: 'macrolides_statins',
    severity: 'severe',
    groupA: ['clarithromycin', 'كلاريثروميسين', 'klacid', 'كلاسيد', 'erythromycin', 'إريثروميسين', 'اريثروميسين'],
    groupB: ['simvastatin', 'سيمفاستاتين', 'zocor', 'زوكور', 'atorvastatin', 'أتورفاستاتين', 'اتورفاستاتين', 'lipitor', 'ليبيتور'],
    effectAr: 'تداخل خطير: تثبط بعض المضادات الحيوية (الماكروليدات) تكسير أدوية الكوليسترول (الستاتينات)، مما يرفع خطر تلف وانحلال العضلات (Rhabdomyolysis).',
    recommendationAr: 'راجع الطبيب أو الصيدلي فوراً؛ قد يلزم إيقاف الستاتين مؤقتاً أثناء فترة المضاد الحيوي أو اختيار مضاد بديل.',
  },
  {
    id: 'ssri_tramadol',
    severity: 'severe',
    groupA: ['fluoxetine', 'فلوكسيتين', 'prozac', 'بروزاك', 'sertraline', 'سيرترالين', 'escitalopram', 'إسيتالوبرام', 'cipralex', 'سيبراليكس', 'paroxetine', 'باروكسيتين'],
    groupB: ['tramadol', 'ترامادول'],
    effectAr: 'تداخل خطير: الجمع بين مضادات الاكتئاب (SSRIs) والترامادول يزيد من خطر متلازمة السيروتونين والنوبات التشنجية.',
    recommendationAr: 'تجنب الجمع بينهما واستشر الطبيب لتحديد مسكن بديل آمن.',
  },
  {
    id: 'clopidogrel_omeprazole',
    severity: 'moderate',
    groupA: ['clopidogrel', 'كلوبيدوجريل', 'plavix', 'بلافيكس'],
    groupB: ['omeprazole', 'أوميبرازول', 'اوميبرازول', 'esomeprazole', 'إيزوميبرازول', 'ايزوميبرازول', 'nexium', 'نيكسيوم', 'losec', 'لوسيك'],
    effectAr: 'تداخل متوسط إلى مهم: يقلل أوميبرازول وإيزوميبرازول من تنشيط الكلوبيدوجريل في الكبد، مما قد يُضعف فاعليته في الوقاية من الجلطات.',
    recommendationAr: 'ناقش مع طبيبك أو الصيدلي استخدام بديل مناسب لحماية المعدة مثل بانتوبرازول (Pantoprazole).',
  },
  {
    id: 'fluoroquinolones_minerals',
    severity: 'moderate',
    groupA: ['ciprofloxacin', 'سيبروفلوكساسين', 'cipro', 'سيبرو', 'levofloxacin', 'ليفوفلوكساسين', 'tavanic', 'تافانيك', 'moxifloxacin', 'موكسيفلوكساسين'],
    groupB: ['calcium', 'كالسيوم', 'iron', 'حديد', 'ferrous', 'zinc', 'زنك', 'magnesium', 'ماغنيسيوم', 'maalox', 'مالوكس', 'gaviscon', 'جافيسكون', 'antacid', 'مضاد حموضة'],
    effectAr: 'تداخل متوسط: ترتبط المعادن ومضادات الحموضة بالمضاد الحيوي في المعدة وتقلل امتصاصه بشكل كبير مما قد يسبب فشل العلاج.',
    recommendationAr: 'استشر الصيدلي لتنظيم التوقيت؛ يُنصح عادة بأخذ المضاد الحيوي قبل المعادن بساعتين على الأقل أو بعدها بـ 4 إلى 6 ساعات.',
  },
  {
    id: 'tetracyclines_minerals',
    severity: 'moderate',
    groupA: ['doxycycline', 'دوكسيسيكلين', 'vibramycin', 'فيبراميسين', 'tetracycline', 'تتراسيكلين'],
    groupB: ['calcium', 'كالسيوم', 'iron', 'حديد', 'ferrous', 'zinc', 'زنك', 'maalox', 'مالوكس', 'antacid', 'مضاد حموضة'],
    effectAr: 'تداخل متوسط: يقلل الكالسيوم والحديد ومضادات الحموضة من امتصاص الدوكسيسيكلين ويضعف فاعليته العلاجية.',
    recommendationAr: 'راجع الصيدلي لتنظيم المباعدة الزمنية (غالباً 2 إلى 3 ساعات على الأقل بين الجرعتين).',
  },
  {
    id: 'corticosteroids_nsaids',
    severity: 'moderate',
    groupA: ['prednisolone', 'بريدنيزولون', 'dexamethasone', 'ديكساميثازون', 'cortisone', 'كورتيزون', 'hydrocortisone', 'هيدروكورتيزون'],
    groupB: NSAID_KEYWORDS,
    effectAr: 'تداخل متوسط إلى مهم: يزيد الجمع بين الكورتيزون ومضادات الالتهاب المسكنة (NSAIDs) من احتمالية تهيج وقرحة ونزيف المعدة.',
    recommendationAr: 'لا تجمع بينهما دون استشارة الطبيب، وقد يصف الطبيب دواءً واقياً للمعدة أو مسكناً بديلاً.',
  },
  {
    id: 'antidiabetics_betablockers',
    severity: 'moderate',
    groupA: ['insulin', 'إنسولين', 'انسولين', 'glimepiride', 'جليميبيريد', 'amaryl', 'أماريل', 'اماريل', 'glibenclamide', 'جليبنكلاميد', 'gliclazide', 'جليكلازيد', 'diamicron', 'دياميكرون'],
    groupB: ['propranolol', 'بروبرانولول', 'inderal', 'إنديرال', 'bisoprolol', 'بيسوبرولول', 'concor', 'كونكور', 'atenolol', 'أتينولول', 'اتينولول', 'metoprolol', 'ميتوبرولول'],
    effectAr: 'تداخل متوسط: قد تُخفي حاصرات بيتا بعض الأعراض التحذيرية لهبوط سكر الدم (مثل خفقان وتسارع القلب).',
    recommendationAr: 'راقب قياسات سكر الدم بانتظام واستشر طبيبك حول العلامات البديلة لهبوط السكر مثل التعرق والدوخة.',
  },
];

function matchesAnyKeyword(haystack: string, keywords: string[]): boolean {
  return keywords.some(kw => haystack.includes(normalizeStr(kw)));
}

/**
 * Runs deterministic, clinically grounded drug-drug interaction rules locally
 * across medicine names and any locally resolved active ingredients.
 */
export function checkDeterministicInteractions(
  medicines: string[],
  matchedIngredients: { medicine: string; ingredient: string }[] = []
): DrugInteractionDetail[] {
  if (!Array.isArray(medicines) || medicines.length < 2) return [];

  const ingredientByMed = new Map<string, string>();
  for (const item of matchedIngredients) {
    ingredientByMed.set(item.medicine, item.ingredient);
  }

  const normalizedEntries = medicines.map(med => ({
    label: med,
    searchable: normalizeStr(`${med} ${ingredientByMed.get(med) || ''}`),
  }));

  const findings: DrugInteractionDetail[] = [];
  const seenPairs = new Set<string>();

  for (let i = 0; i < normalizedEntries.length; i++) {
    for (let j = i + 1; j < normalizedEntries.length; j++) {
      const a = normalizedEntries[i];
      const b = normalizedEntries[j];

      for (const rule of DETERMINISTIC_DDI_RULES) {
        const directMatch = matchesAnyKeyword(a.searchable, rule.groupA) && matchesAnyKeyword(b.searchable, rule.groupB);
        const reverseMatch = !rule.allowSameGroupPair &&
          matchesAnyKeyword(b.searchable, rule.groupA) &&
          matchesAnyKeyword(a.searchable, rule.groupB);

        if (directMatch || reverseMatch) {
          const pairKey = `${rule.id}::${[a.label, b.label].sort().join('||')}`;
          if (!seenPairs.has(pairKey)) {
            seenPairs.add(pairKey);
            findings.push({
              medicineA: a.label,
              medicineB: b.label,
              severity: rule.severity,
              effectAr: rule.effectAr,
              recommendationAr: rule.recommendationAr,
            });
          }
        }
      }
    }
  }

  return findings;
}
