import { Router, Request, Response } from 'express';
import {
  getAllMedicines,
  searchMedicines,
  findMedicineById,
  findActiveIngredientById,
  findAlternativesForActive,
  getAllActiveIngredients,
  getLabReferences,
} from '../repositories/medicalRepository.ts';

const router = Router();

router.get('/api/medicines', (req: Request, res: Response) => {
  const query = req.query.q as string;
  if (!query) {
    return res.json(getAllMedicines());
  }
  return res.json(searchMedicines(query));
});

router.get('/api/medicines/:id/alternatives', (req: Request, res: Response) => {
  const { id } = req.params;
  const med = findMedicineById(id);
  if (!med) {
    return res.status(404).json({ error: 'الدواء غير موجود' });
  }
  const active = findActiveIngredientById(med.activeIngredientId);
  const alternatives = findAlternativesForActive(
    med.activeIngredientId,
    med.id,
    med.strength,
    med.dosageForm
  );

  return res.json({
    medicine: med,
    activeIngredient: active,
    alternatives,
  });
});

router.get('/api/active-ingredients', (_req: Request, res: Response) => {
  return res.json(getAllActiveIngredients());
});

router.get('/api/lab-references', (req: Request, res: Response) => {
  const category = req.query.category as string | undefined;
  return res.json(getLabReferences(category));
});

export default router;
