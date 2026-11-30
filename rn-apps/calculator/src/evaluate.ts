import { add, decimal, div, mul, neg, textOf, type Decimal } from './decimal';

type Token = { kind: 'number'; value: string } | { kind: 'op'; value: string } | { kind: 'name'; value: string };
function tokenize(input: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const c = input[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/\d|\./.test(c ?? '')) {
      let value = '';
      while (i < input.length && /[\d.]/.test(input[i] ?? '')) value += input[i++];
      if ((value.match(/\./g) ?? []).length > 1 || value === '.') throw new Error('Invalid number');
      out.push({ kind: 'number', value }); continue;
    }
    if (/[a-z]/i.test(c ?? '')) {
      let value = '';
      while (i < input.length && /[a-z]/i.test(input[i] ?? '')) value += input[i++];
      out.push({ kind: 'name', value: value.toLowerCase() }); continue;
    }
    if ('+-*/()%^!'.includes(c ?? '')) { out.push({ kind: 'op', value: c ?? '' }); i++; continue; }
    throw new Error(`Unexpected character '${c}'`);
  }
  return out;
}
export function evaluate(input: string, degrees = true): string {
  const tokens = tokenize(input);
  let pos = 0;
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];
  const primary = (): Decimal => {
    const t = take();
    if (!t) throw new Error('Incomplete expression');
    if (t.kind === 'number') return decimal(t.value);
    if (t.kind === 'name') {
      if (t.value === 'pi') return decimal('3.141592653589793238462643383279');
      if (t.value === 'e') return decimal('2.718281828459045235360287471352');
      if (!['sin', 'cos', 'tan', 'ln', 'log', 'sqrt'].includes(t.value)) throw new Error(`Unknown function ${t.value}`);
      const parenthesized = peek()?.value === '(';
      if (parenthesized) take();
      const arg = sum();
      if (parenthesized && take()?.value !== ')') throw new Error('Missing )');
      const n = Number(textOf(arg));
      const angle = degrees ? n * Math.PI / 180 : n;
      const answer = t.value === 'sin' ? Math.sin(angle) : t.value === 'cos' ? Math.cos(angle) : t.value === 'tan' ? Math.tan(angle) : t.value === 'ln' ? Math.log(n) : t.value === 'log' ? Math.log10(n) : Math.sqrt(n);
      if (!Number.isFinite(answer)) throw new Error(`${t.value} is undefined for this value`);
      return decimal(answer.toPrecision(15));
    }
    if (t.value === '(') { const v = sum(); if (take()?.value !== ')') throw new Error('Missing )'); return v; }
    if (t.value === '+' || t.value === '-') return t.value === '-' ? neg(primary()) : primary();
    throw new Error('Expected a number');
  };
  const postfix = (): Decimal => {
    let v = primary();
    while (peek()?.value === '%' || peek()?.value === '!') {
      const op = take()?.value;
      if (op === '%') v = div(v, decimal('100'));
      else {
        const n = Number(textOf(v));
        if (!Number.isInteger(n) || n < 0) throw new Error('Factorial requires a nonnegative integer');
        let product = 1n;
        for (let i = 2n; i <= BigInt(n); i++) product *= i;
        v = { n: product, s: 0 };
      }
    }
    return v;
  };
  const power = (): Decimal => {
    const left = postfix();
    if (peek()?.value !== '^') return left;
    take();
    const right = power();
    const exponent = Number(textOf(right));
    if (!Number.isInteger(exponent) || exponent < 0) {
      const answer = Math.pow(Number(textOf(left)), exponent);
      if (!Number.isFinite(answer)) throw new Error('Power is undefined for this value');
      return decimal(answer.toPrecision(15));
    }
    let out = decimal('1');
    for (let i = 0; i < exponent; i++) out = mul(out, left);
    return out;
  };
  const product = (): Decimal => {
    let v = power();
    while (peek()?.value === '*' || peek()?.value === '/') { const op = take()?.value; const r = power(); v = op === '*' ? mul(v, r) : div(v, r); }
    return v;
  };
  const sum = (): Decimal => {
    let v = product();
    while (peek()?.value === '+' || peek()?.value === '-') { const op = take()?.value; const r = product(); v = add(v, op === '+' ? r : neg(r)); }
    return v;
  };
  if (!tokens.length) throw new Error('Empty expression');
  const result = sum();
  if (pos !== tokens.length) throw new Error('Unexpected operator');
  return textOf(result);
}
