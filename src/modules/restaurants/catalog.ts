import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../services/resources';
export const catalogRouter = Router();
const pageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(1000000).default(0)
});
catalogRouter.get('/', async (req, res) => {
  const { limit, offset } = pageSchema.parse(req.query);
  const restaurants = await db.restaurant.findMany({
    orderBy: { id: 'asc' }, skip: offset, take: limit,
    select: { id: true, name: true, lat: true, lng: true }
  });
  res.json({ restaurants, limit, offset });
});
catalogRouter.get('/:id/menu', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const restaurant = await db.restaurant.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!restaurant) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Restaurant not found' } }); return; }
  const items = await db.menuItem.findMany({
    where: { restaurantId: id, available: true }, orderBy: { name: 'asc' },
    select: { id: true, name: true, price: true }
  });
  res.json({ restaurant, items: items.map(item => ({ ...item, price: item.price.toString() })) });
});
