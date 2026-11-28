import { describe, expect, it } from 'vitest';
import { allocateProportional, isServiceName, percentOf, servicePercent, splitBill, type BillItem } from './core';

const people = [{ id: 'ana', name: 'Ana' }, { id: 'bruno', name: 'Bruno' }, { id: 'carla', name: 'Carla' }];
const item = (id: string, quantity: number, unitCents: number, assignedTo: string[]): BillItem => ({ id, name: id, quantity, unitCents, assignedTo });
const sum = (values: Record<string, number>) => Object.values(values).reduce((a, b) => a + b, 0);

describe('service charge', () => {
  it('charges each person 10% of their own consumption (receipt 1: 89.80 + 8.98)', () => {
    const items = [item('batata', 1, 2400, ['ana']), item('dadinhos', 1, 3400, ['ana']), item('original', 2, 1590, ['bruno'])];
    const result = splitBill(items, people.slice(0, 2), 898);
    expect(result.consumption).toEqual({ ana: 5800, bruno: 3180 });
    expect(result.service).toEqual({ ana: 580, bruno: 318 });
    expect(result.totals).toEqual({ ana: 6380, bruno: 3498 });
    expect(result.totalCents).toBe(9878);
    expect(sum(result.totals)).toBe(9878);
  });

  it('reconciles receipt 2 (173.10 + 17.31) with shared items', () => {
    const items = [item('original', 2, 1590, ['ana', 'bruno']), item('smoked', 1, 4680, ['ana']), item('artesanal', 1, 3780, ['carla']), item('heineken', 3, 1890, ['bruno', 'carla'])];
    const result = splitBill(items, people, 1731);
    expect(result.subtotalCents).toBe(17310);
    expect(result.totalCents).toBe(19041);
    expect(sum(result.totals)).toBe(19041);
    expect(sum(result.service)).toBe(1731);
    for (const person of people) expect(Math.abs(result.service[person.id] - result.consumption[person.id] / 10)).toBeLessThan(1);
  });

  it('distributes leftover cents to the largest remainders, ties by order', () => {
    expect(allocateProportional(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateProportional(10, [1, 2])).toEqual([3, 7]);
    expect(allocateProportional(5, [0, 0])).toEqual([0, 0]);
    expect(allocateProportional(0, [3, 4])).toEqual([0, 0]);
  });

  it('gives no service to people who consumed nothing', () => {
    const result = splitBill([item('tea', 1, 1000, ['ana'])], people, 100);
    expect(result.service).toEqual({ ana: 100, bruno: 0, carla: 0 });
  });

  it('flags a service charge nobody can carry yet', () => {
    const result = splitBill([item('tea', 1, 1000, [])], people, 100);
    expect(result.serviceUnallocated).toBe(true);
    expect(result.unassigned).toEqual(['tea']);
    expect(splitBill([], people, 0).serviceUnallocated).toBe(false);
  });

  it('keeps every split exact and every share within a cent of its proportion', () => {
    let seed = 42;
    const random = (max: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % max; };
    for (let run = 0; run < 500; run++) {
      const group = people.slice(0, 1 + random(3));
      const items = Array.from({ length: 1 + random(8) }, (_, index) => {
        const assigned = group.filter(() => random(2) === 1).map(person => person.id);
        return item(`i${index}`, 1 + random(4), random(20000), assigned.length ? assigned : [group[0].id]);
      });
      const service = random(5000);
      const result = splitBill(items, group, service);
      const consumed = sum(result.consumption);
      expect(result.serviceUnallocated).toBe(consumed === 0 && service > 0);
      if (consumed === 0) continue;
      expect(sum(result.totals)).toBe(result.totalCents);
      expect(sum(result.service)).toBe(service);
      for (const person of group) expect(Math.abs(result.service[person.id] - service * result.consumption[person.id] / consumed)).toBeLessThan(1);
    }
  });
});

describe('service names', () => {
  it('recognizes common receipt labels', () => {
    for (const name of ['Servico', 'Serviço', 'Taxa de serviço', 'SERVIÇO 10%', 'Service charge', 'Tip', 'Servicio', 'Propina', 'Gorjeta', '10%']) expect(isServiceName(name)).toBe(true);
    for (const name of ['Batata frita', 'Original 600ml', 'Tilápia', 'Heineken', 'Stripes']) expect(isServiceName(name)).toBe(false);
  });
});

describe('service percentage', () => {
  it('rounds half up to the cent and recovers the receipts\' 10%', () => {
    expect(percentOf(8980, 10)).toBe(898);
    expect(percentOf(17310, 10)).toBe(1731);
    expect(percentOf(1005, 10)).toBe(101);
    expect(percentOf(1004, 10)).toBe(100);
    expect(percentOf(5000, 0)).toBe(0);
    expect(servicePercent(898, 8980)).toBe(10);
    expect(servicePercent(1731 + 898, 17310 + 8980)).toBe(10);
    expect(servicePercent(100, 0)).toBe(0);
  });
});
