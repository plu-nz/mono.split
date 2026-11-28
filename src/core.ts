export interface BillItem {
  id: string;
  name: string;
  quantity: number;
  unitCents: number;
  assignedTo: string[];
}

export interface Participant {
  id: string;
  name: string;
  /** The default "Me" name, translated with the interface until the user edits it. */
  autoName?: boolean;
}

export interface SplitResult {
  /** What each person pays: consumption plus their share of the service charge. */
  totals: Record<string, number>;
  /** Each person's share of the item lines assigned to them. */
  consumption: Record<string, number>;
  /** Each assigned item's cents per person, keyed by item id then person id. */
  shares: Record<string, Record<string, number>>;
  /** Each person's share of the service charge, proportional to consumption. */
  service: Record<string, number>;
  unassigned: string[];
  subtotalCents: number;
  serviceCents: number;
  totalCents: number;
  /** A service charge exists but nobody has consumption to carry it yet. */
  serviceUnallocated: boolean;
}

export function parseMoney(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

export function moneyFromDigits(value: string): number | null {
  const digits = value.replace(/\D/g, '').replace(/^0+/, '');
  if (!digits) return 0;
  if (digits.length > 10) return null;
  return Number(digits);
}

export function formatMoney(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Splits `amount` in proportion to `weights` using the largest-remainder
 * method, so the shares always add up to `amount` exactly. Ties go to the
 * earlier weight. Returns all zeros when every weight is zero.
 */
export function allocateProportional(amount: number, weights: number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (amount <= 0 || total <= 0) return weights.map(() => 0);
  const big = BigInt(amount);
  const bigTotal = BigInt(total);
  const shares = weights.map(weight => big * BigInt(weight) / bigTotal);
  const remainders = weights.map((weight, index) => ({ index, rest: big * BigInt(weight) % bigTotal }));
  let left = amount - shares.reduce((sum, share) => sum + Number(share), 0);
  remainders.sort((a, b) => a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1);
  const result = shares.map(Number);
  for (const { index } of remainders) { if (left <= 0) break; result[index] += 1; left -= 1; }
  return result;
}

export function splitBill(items: BillItem[], participants: Participant[], serviceCents = 0): SplitResult {
  const consumption: Record<string, number> = Object.fromEntries(participants.map(person => [person.id, 0]));
  const unassigned: string[] = [];
  const itemShares: Record<string, Record<string, number>> = {};
  let subtotalCents = 0;
  for (const item of items) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || !Number.isSafeInteger(item.unitCents) || item.unitCents < 0) continue;
    const lineCents = item.quantity * item.unitCents;
    if (!Number.isSafeInteger(lineCents)) continue;
    subtotalCents += lineCents;
    const selected = participants.filter(person => item.assignedTo.includes(person.id));
    if (selected.length === 0) { unassigned.push(item.id); continue; }
    const base = Math.floor(lineCents / selected.length);
    const remainder = lineCents % selected.length;
    itemShares[item.id] = {};
    selected.forEach((person, index) => {
      const share = base + (index < remainder ? 1 : 0);
      itemShares[item.id][person.id] = share;
      consumption[person.id] += share;
    });
  }
  const service = Number.isSafeInteger(serviceCents) && serviceCents > 0 ? serviceCents : 0;
  const shares = allocateProportional(service, participants.map(person => consumption[person.id]));
  const serviceShare: Record<string, number> = Object.fromEntries(participants.map((person, index) => [person.id, shares[index]]));
  const totals: Record<string, number> = Object.fromEntries(participants.map(person => [person.id, consumption[person.id] + serviceShare[person.id]]));
  const allocated = shares.reduce((sum, share) => sum + share, 0);
  return { totals, consumption, shares: itemShares, service: serviceShare, unassigned, subtotalCents, serviceCents: service, totalCents: subtotalCents + service, serviceUnallocated: service > 0 && allocated === 0 };
}

/** `percent` of `cents`, rounded half up to the cent. */
export function percentOf(cents: number, percent: number): number {
  return Math.floor((cents * percent + 50) / 100);
}

/** The whole percentage closest to `serviceCents` out of `subtotalCents`. */
export function servicePercent(serviceCents: number, subtotalCents: number): number {
  return subtotalCents > 0 ? Math.round(serviceCents * 100 / subtotalCents) : 0;
}

export const DEFAULT_SERVICE_PERCENT = 10;
export const MAX_SERVICE_PERCENT = 30;

const SERVICE_NAME = /\b(servi[cç]os?|servicio|service(\s+charge)?|taxa\s+de\s+servi[cç]o|gorjeta|propina|tip|gratuity)\b|\b10\s*%/i;

/** Recognizes a receipt line that is a service charge rather than something consumed. */
export function isServiceName(name: string): boolean {
  return SERVICE_NAME.test(name.normalize('NFC'));
}
