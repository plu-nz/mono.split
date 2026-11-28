import { expect, it } from 'vitest';
import { splitBill, type BillItem } from './core';
import { detailedText, summaryText } from './summary';

const t = (english: string) => english;
const people = [{ id: 'me', name: 'Me' }, { id: 'paulo', name: 'Paulo' }];
const items: BillItem[] = [
  { id: 'a', name: 'ORIGINAL 600ML', quantity: 2, unitCents: 1590, assignedTo: ['me', 'paulo'] },
  { id: 'b', name: 'SMOKED BURGER', quantity: 1, unitCents: 4680, assignedTo: ['me'] },
  { id: 'c', name: 'HAMBURGUER ARTESANAL', quantity: 1, unitCents: 3780, assignedTo: ['paulo'] },
  { id: 'd', name: 'HEINEKEN 600ML', quantity: 3, unitCents: 1890, assignedTo: ['me', 'paulo'] },
];
const result = splitBill(items, people, 1731);

it('copies a summary with the total, the service and each person', () => {
  expect(summaryText(people, result, t, 10)).toBe([
    'Split bill — 190.41',
    'Service charge 10% 17.31 split by what each person had',
    '',
    'Me: 100.16',
    'Paulo: 90.25',
  ].join('\n'));
});

it('copies each person item by item, adding up to their total', () => {
  expect(detailedText(items, people, result, t, 10)).toBe([
    'Split bill — 190.41',
    'Service charge 10% 17.31 split by what each person had',
    '',
    'Me — 100.16',
    '• ORIGINAL 600ML (2 × 15.90 ÷ 2): 15.90',
    '• SMOKED BURGER: 46.80',
    '• HEINEKEN 600ML (3 × 18.90 ÷ 2): 28.35',
    'Subtotal: 91.05',
    'Service charge: 9.11',
    '',
    'Paulo — 90.25',
    '• ORIGINAL 600ML (2 × 15.90 ÷ 2): 15.90',
    '• HAMBURGUER ARTESANAL: 37.80',
    '• HEINEKEN 600ML (3 × 18.90 ÷ 2): 28.35',
    'Subtotal: 82.05',
    'Service charge: 8.20',
  ].join('\n'));
});
