import { formatMoney, type BillItem, type Participant, type SplitResult } from './core';

type Translate = (english: string) => string;
const nameOf = (person: Participant, t: Translate) => person.name.trim() || t('Person');

function header(result: SplitResult, t: Translate, percent?: number): string[] {
  return [
    `${t('Split bill')} — ${formatMoney(result.totalCents)}`,
    ...(result.serviceCents > 0 ? [`${t('Service charge')}${percent ? ` ${percent}%` : ''} ${formatMoney(result.serviceCents)} ${t('split by what each person had')}`] : []),
  ];
}

/** The bill total, the service charge, and what each person pays. */
export function summaryText(people: Participant[], result: SplitResult, t: Translate, percent?: number): string {
  return [...header(result, t, percent), '', ...people.map(person => `${nameOf(person, t)}: ${formatMoney(result.totals[person.id] ?? 0)}`)].join('\n');
}

/** Each person's items and shares, then their subtotal, service and total. */
export function detailedText(items: BillItem[], people: Participant[], result: SplitResult, t: Translate, percent?: number): string {
  const blocks = people.map(person => {
    const lines = [`${nameOf(person, t)} — ${formatMoney(result.totals[person.id] ?? 0)}`];
    items.forEach((item, index) => {
      const share = result.shares[item.id]?.[person.id];
      if (share === undefined) return;
      const sharedBy = Object.keys(result.shares[item.id]).length;
      const name = item.name.trim() || `${t('ITEM')} ${index + 1}`;
      const detail = [item.quantity > 1 ? `${item.quantity} × ${formatMoney(item.unitCents)}` : '', sharedBy > 1 ? `÷ ${sharedBy}` : ''].filter(Boolean).join(' ');
      lines.push(`• ${name}${detail ? ` (${detail})` : ''}: ${formatMoney(share)}`);
    });
    if (result.serviceCents > 0) {
      lines.push(`${t('Subtotal')}: ${formatMoney(result.consumption[person.id] ?? 0)}`);
      lines.push(`${t('Service charge')}: ${formatMoney(result.service[person.id] ?? 0)}`);
    }
    return lines.join('\n');
  });
  return [...header(result, t, percent), '', blocks.join('\n\n')].join('\n');
}
