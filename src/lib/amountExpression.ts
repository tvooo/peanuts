/**
 * Evaluates an amount typed in German notation, with arithmetic: `12,50`, `1.234,56`,
 * `12,50+3`, `3*4,20`, `(10+5)/3`, `-20`. Returns cents, or null for anything else.
 * Empty input is null too; callers tell it apart from invalid input themselves.
 */
export function evaluateAmount(input: string): number | null {
  const tokens = tokenize(input);
  if (!tokens?.length) return null;
  let pos = 0;

  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function expression(): number {
    let value = term();
    while (peek() === "+" || peek() === "-") {
      value = next() === "+" ? value + term() : value - term();
    }
    return value;
  }

  function term(): number {
    let value = factor();
    while (peek() === "*" || peek() === "/") {
      value = next() === "*" ? value * factor() : value / factor();
    }
    return value;
  }

  function factor(): number {
    const token = next();
    if (token === "-") return -factor();
    if (token === "+") return factor();
    if (token === "(") {
      const value = expression();
      if (next() !== ")") throw new SyntaxError();
      return value;
    }
    if (typeof token === "number") return token;
    throw new SyntaxError();
  }

  try {
    const value = expression();
    if (pos !== tokens.length || !Number.isFinite(value)) return null;
    // Round euros to cents, avoiding float drift such as 0.1 + 0.2
    return Math.round(Number((value * 100).toFixed(6)));
  } catch {
    return null;
  }
}

type Token = number | "+" | "-" | "*" | "/" | "(" | ")";

const OPERATORS: Record<string, Token> = {
  "+": "+",
  "-": "-",
  "−": "-",
  "*": "*",
  "×": "*",
  x: "*",
  X: "*",
  "/": "/",
  ":": "/",
  "÷": "/",
  "(": "(",
  ")": ")",
};

function tokenize(input: string): Token[] | null {
  const tokens: Token[] = [];
  const text = input.replace(/[\s€]/g, "");
  let i = 0;
  while (i < text.length) {
    const number = /^(\d[\d.]*(,\d*)?|,\d+)/.exec(text.slice(i))?.[0];
    if (number) {
      const value = parseNumber(number);
      if (value === null) return null;
      tokens.push(value);
      i += number.length;
      continue;
    }
    const operator = OPERATORS[text[i]!];
    if (!operator) return null;
    tokens.push(operator);
    i++;
  }
  return tokens;
}

/** `1.234,5` and `1.234` use dots for thousands; `12.5` (no comma) uses one as the decimal point */
function parseNumber(text: string): number | null {
  if (text.includes(",")) {
    if (text.includes(".") && !/^\d{1,3}(\.\d{3})+,/.test(text)) return null;
    return Number(text.replace(/\./g, "").replace(",", "."));
  }
  if (/^\d{1,3}(\.\d{3})+$/.test(text)) return Number(text.replace(/\./g, ""));
  if ((text.match(/\./g) ?? []).length > 1) return null;
  return Number(text);
}
