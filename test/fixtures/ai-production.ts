export const productionTrace = {
  dataAsOf: '2026-12-01T10:00:00.000Z',
  taskNumber: '9502.1',
  parentTaskNumber: '9503.2',
  entity: { name: 'Втулка', designation: 'ДЕМО-501' },
  orderNumber: '99-9504',
  incomplete: false as const,
  multipleParents: false as const,
  deficitWithPlannedIncoming: -3,
  quantity: 5,
  completed: 2,
  operations: [
    { name: 'Резка', completed: 5 },
    { name: 'Токарная обработка', completed: 2 },
    { name: 'Контроль', completed: null }
  ]
};

export const productionTask = {
  dataAsOf: productionTrace.dataAsOf,
  taskNumber: '9503.2',
  positions: [
    { name: 'Втулка', designation: 'ДЕМО-501', quantity: 5, completed: 2 },
    { name: 'Корпус', designation: 'ДЕМО-502', quantity: 1, completed: 1 },
    { name: 'Ось', designation: 'ДЕМО-503', quantity: 4, completed: null }
  ]
};

export function productionSnapshot(
  id: string,
  reading: object,
  children: string[]
): object {
  const surfaceId = 'sep-production-' + id;

  return {
    type: 'ACTIVITY_SNAPSHOT',
    messageId: 'a2ui-surface-' + surfaceId,
    activityType: 'a2ui-surface',
    replace: true,
    content: {
      a2ui_operations: [
        {
          version: '1.0',
          createSurface: {
            surfaceId,
            catalogId: 'urn:pksep:yui:production:1',
            components: [
              { id: 'root', component: 'Production', children },
              ...children.map(component => ({ id: component, component }))
            ],
            dataModel: { reading }
          }
        }
      ]
    }
  };
}
