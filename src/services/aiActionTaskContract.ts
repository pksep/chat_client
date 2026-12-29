import { z } from 'zod';

const erpCardUrl = z
  .string()
  .max(2048)
  .refine(value => {
    try {
      const url = new URL(value);

      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.hash
      )
        return false;

      if (url.pathname === '/filebase') {
        const query = url.searchParams;
        const name = query.get('fileQ')?.trim();
        const ids = query.getAll('fileId');

        if (
          ids.length > 1 ||
          (ids.length &&
            (!/^[1-9]\d*$/.test(ids[0]) ||
              !Number.isSafeInteger(Number(ids[0]))))
        ) {
          return false;
        }

        return (
          Boolean(name && name.length <= 255) &&
          query.getAll('fileQ').length === 1 &&
          query.getAll('fileCategory').length <= 1 &&
          (!query.has('fileCategory') || query.get('fileCategory') === 'ban') &&
          Array.from(query.keys()).every(
            key => key === 'fileQ' || key === 'fileCategory' || key === 'fileId'
          )
        );
      }

      return (
        !url.search &&
        /^\/(?:baseproducts\/(?:detal|product)|cbed|basematerials)\/edit\/false\/[1-9]\d*\/?$/.test(
          url.pathname
        )
      );
    } catch {
      return false;
    }
  })
  .optional()
  .catch(undefined);

/** Старые записи могут содержать некорректную ссылку. На кнопке оставляем исходный адрес. */
export function erpCardIdentity(value: string): string | undefined {
  const valid = erpCardUrl.parse(value);
  if (!valid) return undefined;

  const url = new URL(valid);

  if (url.pathname === '/filebase') {
    url.searchParams.sort();
    if (url.searchParams.has('fileId')) url.searchParams.delete('fileQ');
  } else {
    url.pathname = url.pathname.replace(/\/$/u, '');
  }

  return url.href;
}

export const aiActionTaskSchema = z.object({
  id: z.string().min(1),
  requestId: z.string().min(1),
  title: z.string(),
  summary: z.string().optional(),
  revision: z.number().int().positive(),
  version: z.number().int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  approved: z.boolean(),
  createdAt: z.number(),
  updatedAt: z.number(),
  completed: z.number(),
  automaticVerification: z.boolean().optional(),
  status: z.enum([
    'completed',
    'running',
    'needs_review',
    'waiting_approval',
    'partial',
    'failed',
    'pending'
  ]),
  steps: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      status: z.enum([
        'pending',
        'running',
        'verifying',
        'completed',
        'failed',
        'uncertain',
        'cancelled',
        'blocked',
        'waiting_approval'
      ]),
      message: z.string().optional(),
      resolution: z.string().optional(),
      retryable: z.boolean().optional(),
      completedAt: z.number().optional(),
      erpCardUrl,
      dependencies: z.array(z.string()),
      details: z.object({
        toolName: z.string(),
        input: z.record(z.string(), z.unknown())
      })
    })
  )
});
export type AiActionTask = z.infer<typeof aiActionTaskSchema>;
