import { z } from 'zod';
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  DISPATCH_RADIUS_KM: z.coerce.number().positive().default(5),
  RIDER_SPEED_KMH: z.coerce.number().positive().default(25)
});
export const config = schema.parse(process.env);
