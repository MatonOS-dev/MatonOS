export type Decimal = { n: bigint; s: number };
const pow10 = (n: number): bigint => 10n ** BigInt(n);
export function decimal(text: string): Decimal {
  const sign = text.startsWith('-') ? -1n : 1n;
  const raw = text.replace(/^[+-]/, '');
  const [mantissa, exponentText] = raw.toLowerCase().split('e');
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  const [whole = '0', fraction = ''] = (mantissa ?? '').split('.');
  const digits = `${whole || '0'}${fraction}`;
  const scale = fraction.length - exponent;
  if (scale < 0) return normalize({ n: sign * BigInt(digits || '0') * pow10(-scale), s: 0 });
  return normalize({ n: sign * BigInt(digits || '0'), s: scale });
}
function normalize(a: Decimal): Decimal {
  if (a.n === 0n) return { n: 0n, s: 0 };
  while (a.s > 0 && a.n % 10n === 0n) { a.n /= 10n; a.s--; }
  return a;
}
export function add(a: Decimal, b: Decimal): Decimal {
  const s = Math.max(a.s, b.s);
  return normalize({ n: a.n * pow10(s - a.s) + b.n * pow10(s - b.s), s });
}
export function neg(a: Decimal): Decimal { return { n: -a.n, s: a.s }; }
export function mul(a: Decimal, b: Decimal): Decimal { return normalize({ n: a.n * b.n, s: a.s + b.s }); }
export function div(a: Decimal, b: Decimal, scale = 24): Decimal {
  if (b.n === 0n) throw new Error('Division by zero');
  let numerator = a.n * pow10(b.s + scale);
  let denominator = b.n * pow10(a.s);
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  return normalize({ n: numerator / denominator, s: scale });
}
export function textOf(a: Decimal): string {
  const negative = a.n < 0n;
  let digits = (negative ? -a.n : a.n).toString();
  if (a.s) digits = digits.padStart(a.s + 1, '0').slice(0, -a.s) + '.' + digits.padStart(a.s + 1, '0').slice(-a.s);
  return `${negative ? '-' : ''}${digits}`;
}
export function numberOf(a: Decimal): number { return Number(textOf(a)); }
