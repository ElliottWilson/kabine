// CPF, the Brazilian taxpayer number: 11 digits, the last two computed from the others, written 000.000.000-00.

const digitsOf = (v: string) => v.replace(/\D/g, "");

export function isCpf(v: unknown): v is string {
  if (typeof v !== "string" || !/^[\d\s.-]+$/.test(v)) return false;
  const d = digitsOf(v);
  // 111.111.111-11 and the like pass the sum but are never issued
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const check = (n: number) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Number(d[i]) * (n + 1 - i);
    return ((sum * 10) % 11) % 10;
  };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}

/** Dots and dash as far as the number is typed: "1234567" → "123.456.7". */
export function formatCpf(v: string): string {
  const d = digitsOf(v).slice(0, 11);
  return [d.slice(0, 3), d.slice(3, 6), d.slice(6, 9)].filter(Boolean).join(".") + (d.length > 9 ? `-${d.slice(9)}` : "");
}
