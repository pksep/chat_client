import { Catalog, MessageProcessor, STRICT_VALIDATION } from '@a2ui/web_core';
import { ActivitySnapshotEventSchema } from '@ag-ui/core/schemas';
import { z } from 'zod';

const taskNumber = z
  .string()
  .regex(/^[1-9]\d*(?:\.\d+)?$/u)
  .max(32);
const label = z.string().trim().min(1).max(256);
const count = z.number().finite().nonnegative();
const entity = z
  .object({
    name: label,
    designation: z.string().max(128).nullish()
  })
  .strict();

const base = z
  .object({
    dataAsOf: z.string().datetime(),
    taskNumber
  })
  .strict();

const task = base.extend({
  positions: z
    .array(entity.extend({ quantity: count, completed: count.nullable() }))
    .min(1)
    .max(50)
});

const trace = base.extend({
  entity,
  parentTaskNumber: taskNumber.nullable(),
  orderNumber: label.nullable(),
  stockOrderNumber: label.nullish(),
  multipleParents: z.literal(false),
  incomplete: z.literal(false),
  quantity: count,
  completed: count,
  deficitWithPlannedIncoming: z.number().finite(),
  operations: z
    .array(z.object({ name: label, completed: count.nullable() }).strict())
    .max(64),
  relatedTask: task.optional()
});

export type ProductionTask = z.infer<typeof task>;

export type ProductionReading = z.infer<typeof trace> | ProductionTask;

const blocks = z.enum([
  'ProductionTrace',
  'Operations',
  'ProductionTask',
  'Positions'
]);
const children = z
  .array(blocks)
  .min(1)
  .max(4)
  .describe('REF:#/$defs/ChildList|Production sections');
const root = z.object({ children }).strict();
const catalog = new Catalog('urn:pksep:yui:production:1', '1.0', [
  { name: 'Production', schema: root },
  ...blocks.options.map(name => ({ name, schema: z.object({}).strict() }))
]);

// Принимаем один снимок с локальным каталогом. Внешние функции, разметка и адреса не разрешены.
const envelope = z
  .object({
    a2ui_operations: z
      .array(
        z
          .object({
            version: z.literal('1.0'),
            createSurface: z
              .object({
                surfaceId: z.string(),
                catalogId: z.literal(catalog.id),
                components: z
                  .array(
                    z.union([
                      root.extend({
                        id: z.literal('root'),
                        component: z.literal('Production')
                      }),
                      z.object({ id: blocks, component: blocks }).strict()
                    ])
                  )
                  .min(2)
                  .max(5),
                dataModel: z
                  .object({ reading: z.union([trace, task]) })
                  .strict()
              })
              .strict()
          })
          .strict()
      )
      .length(1)
  })
  .strict();

export function readProductionActivity(
  messageId: string,
  value: unknown
): ProductionReading | undefined {
  const event = ActivitySnapshotEventSchema.safeParse(value);
  const surfaceId = 'sep-production-' + messageId;

  if (
    !event.success ||
    event.data.activityType !== 'a2ui-surface' ||
    event.data.messageId !== 'a2ui-surface-' + surfaceId ||
    event.data.replace !== true
  )
    return;

  const activity = envelope.safeParse(event.data.content);

  if (!activity.success) return;

  const [operation] = activity.data.a2ui_operations;
  const { components } = operation.createSurface;

  if (
    operation.createSurface.surfaceId !== surfaceId ||
    new Set(components.map(block => block.id)).size !== components.length
  )
    return;

  const processor = new MessageProcessor([catalog], undefined, {
    validationConfig: STRICT_VALIDATION
  });

  try {
    if (processor.processMessagesWithErrors([operation]).length) return;

    const surface = processor.model.getSurface(surfaceId);
    if (!surface) return;

    const model = surface.componentsModel;
    const ids = model.getChildIds('root');
    if (
      model.get('root')?.type !== 'Production' ||
      model.size !== ids.length + 1 ||
      ids.some(id => model.get(id)?.type !== id)
    )
      return;

    const data = surface.dataModel.get<unknown>('/reading');

    if (ids.join('/') === 'ProductionTask/Positions') return task.parse(data);

    const reading = trace.parse(data);
    const layout = ['ProductionTrace'];
    if (reading.operations.length) layout.push('Operations');

    if (reading.relatedTask) {
      const number = reading.relatedTask.taskNumber;
      if (number !== reading.taskNumber && number !== reading.parentTaskNumber)
        return;

      layout.push('ProductionTask', 'Positions');
    }

    return ids.join('/') === layout.join('/') ? reading : undefined;
  } catch {
    // Если версия карточки неизвестна, текст и история всё равно доступны.
    return undefined;
  } finally {
    processor.dispose();
  }
}
