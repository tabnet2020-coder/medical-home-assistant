import {
  activeIngredientsList,
  medicinesList,
  labReferencesList,
} from '../../src/data/medicalDatabase.ts';
import { Medicine, ActiveIngredient, LabReference } from '../../src/types.ts';

/**
 * Normalizes Arabic/English strings for resilient search and matching.
 */
export function normalizeStr(str: string): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '') // remove arabic diacritics
    .replace(/[^a-z0-9\u0600-\u06FF]/gi, ' ')
    .trim();
}

export function getAllMedicines(): Medicine[] {
  return medicinesList;
}

export function searchMedicines(query: string): Medicine[] {
  const norm = normalizeStr(query);
  return medicinesList.filter(m => (
    normalizeStr(m.tradeNameAr).includes(norm) ||
    normalizeStr(m.tradeNameEn).includes(norm) ||
    normalizeStr(m.strength).includes(norm) ||
    normalizeStr(m.manufacturer).includes(norm)
  ));
}

export function findMedicineById(id: string): Medicine | undefined {
  return medicinesList.find(m => m.id === id);
}

export function findActiveIngredientById(id?: string): ActiveIngredient | undefined {
  if (!id) return undefined;
  return activeIngredientsList.find(a => a.id === id);
}

export function getAllActiveIngredients(): ActiveIngredient[] {
  return activeIngredientsList;
}

export function getLabReferences(category?: string): LabReference[] {
  if (category) {
    return labReferencesList.filter(l => l.category === category);
  }
  return labReferencesList;
}

export function findAlternativesForActive(
  activeIngredientId: string,
  excludeMedicineId?: string,
  preferredStrength?: string,
  preferredForm?: string
): Medicine[] {
  const refStrength = normalizeStr(preferredStrength || '');
  const refForm = normalizeStr(preferredForm || '');

  return medicinesList
    .filter(m => m.activeIngredientId === activeIngredientId && m.id !== excludeMedicineId)
    .sort((a, b) => {
      const aMatch = (refStrength && normalizeStr(a.strength) === refStrength ? 2 : 0) +
        (refForm && normalizeStr(a.dosageForm) === refForm ? 1 : 0);
      const bMatch = (refStrength && normalizeStr(b.strength) === refStrength ? 2 : 0) +
        (refForm && normalizeStr(b.dosageForm) === refForm ? 1 : 0);
      return bMatch - aMatch;
    });
}

export function findMedicineByBarcode(rawBarcode: string): Medicine | undefined {
  const cleanBarcode = rawBarcode.replace(/\D/g, '');
  return medicinesList.find(m => {
    const mClean = (m.barcode || '').replace(/\D/g, '');
    return m.barcode === rawBarcode || (cleanBarcode.length >= 6 && mClean.includes(cleanBarcode));
  });
}

export { activeIngredientsList, medicinesList, labReferencesList };
