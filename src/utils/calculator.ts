/**
 * Safe mathematical expression evaluator for the Calculated Numeric Input.
 * Supports: +, -, *, /, ×, ÷, %, parentheses, decimals, and Indonesian shortcut suffixes (k/rb, jt).
 * Never uses eval() or Function().
 */

type Token =
  | { type: 'num'; value: number }
  | { type: 'op'; value: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' };

function normalizeExpression(raw: string): string {
  let s = raw
    .trim()
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/,/g, '.')
    .replace(/\s+/g, '');

  // Support quick Indonesian multipliers: 25k / 25rb -> (25*1000), 1.5jt -> (1.5*1000000)
  s = s.replace(/(\d+(?:\.\d+)?)(jt|juta)\b/gi, '($1*1000000)');
  s = s.replace(/(\d+(?:\.\d+)?)(k|rb|ribu)\b/gi, '($1*1000)');

  // Convert percentage like 100000-10% or 50000+11% or standalone 10%
  // Standalone X% -> (X/100)
  // Contextual A + B% -> A + (A * B / 100), A - B% -> A - (A * B / 100)
  s = s.replace(/(\d+(?:\.\d+)?)([+-])(\d+(?:\.\d+)?)%/g, '($1$2($1*$3/100))');
  s = s.replace(/(\d+(?:\.\d+)?)%/g, '($1/100)');

  return s;
}

function tokenize(expr: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = '';
      let dotCount = 0;
      while (i < expr.length && ((expr[i] >= '0' && expr[i] <= '9') || expr[i] === '.')) {
        if (expr[i] === '.') dotCount++;
        if (dotCount > 1) return null;
        numStr += expr[i++];
      }
      const value = Number(numStr);
      if (!Number.isFinite(value)) return null;
      tokens.push({ type: 'num', value });
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      // Handle unary minus/plus
      const prev = tokens[tokens.length - 1];
      if ((ch === '-' || ch === '+') && (!prev || prev.type === 'op' || prev.type === 'lparen')) {
        tokens.push({ type: 'num', value: 0 });
      }
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }

    return null;
  }

  return tokens;
}

export interface CalcResult {
  valid: boolean;
  value: number;
  hasOperator: boolean;
}

export function evaluateNumericExpression(raw: string): CalcResult {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, value: 0, hasOperator: false };

  const normalized = normalizeExpression(trimmed);
  const hasOperator = /[+\-*/%×÷()]/.test(trimmed);

  // Strip trailing operators so live preview still works while typing "50000+"
  const cleanExpr = normalized.replace(/[+\-*/]+$/, '');
  if (!cleanExpr) return { valid: false, value: 0, hasOperator };

  const tokens = tokenize(cleanExpr);
  if (!tokens || tokens.length === 0) {
    return { valid: false, value: 0, hasOperator };
  }

  // Recursive descent parser: expr -> term (('+'|'-') term)*
  let pos = 0;

  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < tokens!.length) {
      const tok = tokens![pos];
      if (tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        pos++;
        const right = parseTerm();
        if (right === null) return null;
        left = tok.value === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number | null {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < tokens!.length) {
      const tok = tokens![pos];
      if (tok.type === 'op' && (tok.value === '*' || tok.value === '/')) {
        pos++;
        const right = parseFactor();
        if (right === null) return null;
        if (tok.value === '/') {
          if (right === 0) return null;
          left = left / right;
        } else {
          left = left * right;
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parseFactor(): number | null {
    if (pos >= tokens!.length) return null;
    const tok = tokens![pos];
    if (tok.type === 'num') {
      pos++;
      return tok.value;
    }
    if (tok.type === 'lparen') {
      pos++;
      const val = parseExpr();
      if (val === null) return null;
      if (pos < tokens!.length && tokens![pos].type === 'rparen') {
        pos++;
      }
      return val;
    }
    return null;
  }

  const result = parseExpr();
  if (result === null || !Number.isFinite(result) || pos !== tokens.length) {
    return { valid: false, value: 0, hasOperator };
  }

  return {
    valid: true,
    value: Math.round(result),
    hasOperator,
  };
}
