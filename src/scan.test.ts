import { expect, it } from 'vitest';
import { answerFromAiStream, imageMime, parseScanAnswer } from './scan';

it('accepts structured candidate lines and flags malformed lines', () => {
  expect(parseScanAnswer('```json\n{"items":[{"name":"Tea","quantity":2,"unitPrice":"3.50"},{"name":"Bad","quantity":0,"unitPrice":"9.00"}]}\n```')).toEqual({ items: [{ name: 'Tea', quantity: 2, unitCents: 350 }], serviceCents: 0, warnings: ['Line 2 could not be read reliably.'] });
});
it('rejects invalid image data', () => { expect(imageMime(new Uint8Array([1,2,3]))).toBeNull(); });

it('reads the last answer from Workers AI streaming events', () => { expect(answerFromAiStream('data: {\"chunk\":{\"answer\":\"{\"}}\n\ndata: {\"chunk\":{\"answer\":\"{\\\"items\\\":[]}\"}}\n\ndata: [DONE]')).toBe('{\"items\":[]}'); });

const receipt1 = (extra: string) => `{"items":[{"name":"1/2 PC BATATA FRITA","quantity":1,"unitPrice":"24.00"},{"name":"1/2 PORCAO DADINHOS","quantity":1,"unitPrice":"34.00"},{"name":"ORIGINAL 600ML","quantity":2,"unitPrice":"15.90"}${extra}`;

it('reads a separate service charge and checks it against the printed totals', () => {
  expect(parseScanAnswer(receipt1('],"serviceCharge":"8.98","subtotal":"89.80","total":"98.78"}'))).toEqual({ items: [{ name: '1/2 PC BATATA FRITA', quantity: 1, unitCents: 2400 }, { name: '1/2 PORCAO DADINHOS', quantity: 1, unitCents: 3400 }, { name: 'ORIGINAL 600ML', quantity: 2, unitCents: 1590 }], serviceCents: 898, warnings: [] });
});
it('moves a service line out of the items', () => {
  const result = parseScanAnswer(receipt1(',{"name":"Servico","quantity":1,"unitPrice":"8.98"}],"serviceCharge":"","subtotal":"89.80","total":"98.78"}'));
  expect(result.items.map(item => item.name)).not.toContain('Servico');
  expect(result.serviceCents).toBe(898);
  expect(result.warnings).toEqual([]);
});
it('warns when the printed totals do not reconcile', () => {
  const result = parseScanAnswer(receipt1('],"serviceCharge":"30.00","subtotal":"99.80","total":"98.78"}'));
  expect(result.warnings).toEqual([
    'The items do not add up to the printed subtotal. Check for missing or misread lines.',
    'The items and service do not add up to the printed total. Check the values.',
    'The service charge is over 20% of the items. Check its value.',
  ]);
});
it('accepts answers without the new fields', () => {
  expect(parseScanAnswer('{"items":[{"name":"Tea","quantity":1,"unitPrice":"3.50"}]}')).toEqual({ items: [{ name: 'Tea', quantity: 1, unitCents: 350 }], serviceCents: 0, warnings: [] });
});
