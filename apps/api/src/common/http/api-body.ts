import { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';

/** Documents a Zod request body in Swagger (validation itself is done by `@Body({ schema })`). */
export const ZodApiBody = (schema: z.ZodType) =>
  ApiBody({ schema: z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as object });
