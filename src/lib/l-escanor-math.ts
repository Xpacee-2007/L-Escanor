const LATEX_COMMAND_RE =
  /\\(?:frac|dfrac|tfrac|cfrac|sqrt|nthroot|sum|prod|coprod|int|iint|iiint|oint|lim|limsup|liminf|sup|inf|max|min|arg|det|dim|gcd|lcm|ker|deg|hom|Pr|log|ln|lg|exp|sin|cos|tan|csc|sec|cot|arcsin|arccos|arctan|sinh|cosh|tanh|coth|cdot|cdots|ldots|vdots|ddots|times|div|pm|mp|ast|star|circ|bullet|leq|le|geq|ge|neq|ne|approx|equiv|sim|simeq|cong|propto|ll|gg|prec|succ|infty|partial|nabla|forall|exists|nexists|in|notin|ni|subset|subseteq|supset|supseteq|cup|cap|setminus|emptyset|varnothing|to|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftarrow|Leftrightarrow|implies|iff|mapsto|uparrow|downarrow|vec|hat|bar|tilde|dot|ddot|acute|grave|check|breve|overline|underline|overbrace|underbrace|widehat|widetilde|overrightarrow|left|right|big|Big|bigg|Bigg|begin|end|matrix|pmatrix|bmatrix|vmatrix|Vmatrix|cases|align|aligned|gather|gathered|array|text|textrm|textbf|textit|mathrm|mathbf|mathit|mathsf|mathtt|mathbb|mathcal|mathfrak|boldsymbol|operatorname|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|varpi|rho|varrho|sigma|varsigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega|aleph|hbar|ell|Re|Im|wp|binom|tbinom|dbinom|choose|pmod|bmod|mod|quad|qquad|hspace|vspace|color|boxed|cancel|bcancel|xcancel|sout|phantom|stackrel|overset|underset|substack|limits|nolimits|not)(?![A-Za-z])/;

const PROSE_LABEL_RE =
  /^(?:note|tip|warning|caution|important|info|todo|fixme|update|example|hint|source|ref|step\s+\d+|figure\s+\d+|table\s+\d+|section\s+\d+)\s*:/i;

function hasEvenPrecedingBackslashes(text: string, index: number): boolean {
  let count = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i -= 1) {
    count += 1;
  }
  return count % 2 === 0;
}

function isBlankLineBoundary(text: string, index: number): boolean {
  if (text[index] !== "\n") return false;
  const next = text[index + 1];
  return next === "\n" || (next === "\r" && text[index + 2] === "\n");
}

function findUnescapedSequence(
  text: string,
  start: number,
  sequence: string,
  stopAtBlankLine: boolean,
): number {
  for (let i = start; i <= text.length - sequence.length; i += 1) {
    if (stopAtBlankLine && isBlankLineBoundary(text, i)) {
      return -1;
    }
    if (text.startsWith(sequence, i) && hasEvenPrecedingBackslashes(text, i)) {
      return i;
    }
  }
  return -1;
}

function findClosingInlineCode(text: string, start: number, tickCount: number): number {
  for (let i = start; i < text.length; i += 1) {
    if (isBlankLineBoundary(text, i)) return -1;
    if (text[i] === "`") {
      let run = 0;
      while (i + run < text.length && text[i + run] === "`") {
        run += 1;
      }
      if (run === tickCount) return i;
      i += run - 1;
    }
  }
  return -1;
}

function findClosingSingleDollar(text: string, start: number): number {
  for (let i = start; i < text.length; i += 1) {
    if (isBlankLineBoundary(text, i)) return -1;
    if (text[i] === "$" && hasEvenPrecedingBackslashes(text, i)) {
      return text[i + 1] === "$" ? -1 : i;
    }
  }
  return -1;
}

function findMatchingDelimiter(
  text: string,
  openIndex: number,
  openChar: string,
  closeChar: string,
): number {
  let depth = 1;
  for (let i = openIndex + 1; i < text.length; i += 1) {
    if (isBlankLineBoundary(text, i)) return -1;
    if (text[i] === openChar && hasEvenPrecedingBackslashes(text, i)) {
      depth += 1;
    } else if (text[i] === closeChar && hasEvenPrecedingBackslashes(text, i)) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isStandaloneSquareBracketLatex(inner: string): boolean {
  if (!inner) return false;
  if (
    inner.includes("`") ||
    inner.includes('"') ||
    inner.includes("'") ||
    /https?:\/\/|www\./i.test(inner) ||
    /^[A-Za-z]:\\/.test(inner) ||
    PROSE_LABEL_RE.test(inner)
  ) {
    return false;
  }
  return LATEX_COMMAND_RE.test(inner);
}

function formatBlockMath(inner: string, beforeOnLine: string): string {
  const linePrefix = beforeOnLine.includes(">") ? beforeOnLine : "";
  const formattedInner = linePrefix
    ? inner
        .split("\n")
        .map((line) => `${linePrefix}${line}`)
        .join("\n")
    : inner;

  return `$$\n${formattedInner}\n${beforeOnLine}$$`;
}

function normalizeProseBlock(text: string): string {
  let out = "";
  let i = 0;
  const len = text.length;

  while (i < len) {
    // 1. Protect inline code spans (`...`, ``...``, etc.)
    if (text[i] === "`" && hasEvenPrecedingBackslashes(text, i)) {
      let runLen = 0;
      while (i + runLen < len && text[i + runLen] === "`") {
        runLen += 1;
      }
      const closePos = findClosingInlineCode(text, i + runLen, runLen);
      const end = closePos !== -1 ? closePos + runLen : i + runLen;
      out += text.slice(i, end);
      i = end;
      continue;
    }

    // 2. Preserve $$...$$ and promote standalone single-line $$...$$ to display math
    if (text[i] === "$" && text[i + 1] === "$" && hasEvenPrecedingBackslashes(text, i)) {
      const closePos = findUnescapedSequence(text, i + 2, "$$", false);
      if (closePos === -1) {
        out += text.slice(i);
        break;
      }

      const inner = text.slice(i + 2, closePos);
      const lineStart = text.lastIndexOf("\n", i - 1) + 1;
      const lineEndRaw = text.indexOf("\n", closePos + 2);
      const lineEnd = lineEndRaw === -1 ? len : lineEndRaw;
      const beforeOnLine = text.slice(lineStart, i);
      const afterOnLine = text.slice(closePos + 2, lineEnd);

      if (
        !inner.includes("\n") &&
        inner.trim().length > 0 &&
        /^(?:\s*>\s*)*[ \t]*$/.test(beforeOnLine) &&
        /^[ \t]*$/.test(afterOnLine)
      ) {
        out += formatBlockMath(inner.trim(), beforeOnLine);
      } else {
        out += text.slice(i, closePos + 2);
      }

      i = closePos + 2;
      continue;
    }

    // 3. Preserve existing $...$ inline math
    if (text[i] === "$" && text[i + 1] !== "$" && hasEvenPrecedingBackslashes(text, i)) {
      const closePos = findClosingSingleDollar(text, i + 1);
      if (closePos !== -1) {
        const candidate = text.slice(i + 1, closePos);
        if (candidate.length > 0 && !candidate.includes("\\[") && !candidate.includes("\\(")) {
          out += text.slice(i, closePos + 1);
          i = closePos + 1;
          continue;
        }
      }
      out += "$";
      i += 1;
      continue;
    }

    // 4. Convert LaTeX \[...\] display math
    if (text[i] === "\\" && text[i + 1] === "[" && hasEvenPrecedingBackslashes(text, i)) {
      const closePos = findUnescapedSequence(text, i + 2, "\\]", false);
      if (closePos === -1) {
        out += "\\[";
        i += 2;
        continue;
      }

      const inner = text.slice(i + 2, closePos).trim();
      if (!inner) {
        out += text.slice(i, closePos + 2);
        i = closePos + 2;
        continue;
      }

      const lineStart = text.lastIndexOf("\n", i - 1) + 1;
      const lineEndRaw = text.indexOf("\n", closePos + 2);
      const lineEnd = lineEndRaw === -1 ? len : lineEndRaw;
      const beforeOnLine = text.slice(lineStart, i);
      const afterOnLine = text.slice(closePos + 2, lineEnd);
      const currentLine = text.slice(lineStart, lineEnd);
      const isTableRow =
        /^\s*\|/.test(currentLine) || (beforeOnLine.includes("|") && afterOnLine.includes("|"));

      if (isTableRow) {
        out += `$${inner.replace(/\r?\n\s*/g, " ")}$`;
      } else if (/^(?:\s*>\s*)*[ \t]*$/.test(beforeOnLine) && /^[ \t]*$/.test(afterOnLine)) {
        out += formatBlockMath(inner, beforeOnLine);
      } else {
        const prefixNewlines = out.endsWith("\n") ? "\n" : "\n\n";
        const suffixNewlines = text[closePos + 2] === "\n" ? "\n" : "\n\n";
        out += `${prefixNewlines}$$\n${inner}\n$$${suffixNewlines}`;
      }

      i = closePos + 2;
      continue;
    }

    // 5. Convert LaTeX \(...\) inline math
    if (text[i] === "\\" && text[i + 1] === "(" && hasEvenPrecedingBackslashes(text, i)) {
      const closePos = findUnescapedSequence(text, i + 2, "\\)", true);
      if (closePos !== -1) {
        const inner = text.slice(i + 2, closePos).trim();
        if (inner.length > 0) {
          out += `$${inner.replace(/\r?\n\s*/g, " ")}$`;
          i = closePos + 2;
          continue;
        }
      }
      out += "\\(";
      i += 2;
      continue;
    }

    // 6. Convert standalone bare [...] blocks ONLY when they contain LaTeX commands
    if (text[i] === "[" && hasEvenPrecedingBackslashes(text, i)) {
      const prevChar = i > 0 ? text[i - 1] : "";
      const lineStart = text.lastIndexOf("\n", i - 1) + 1;
      const beforeOnLine = text.slice(lineStart, i);

      const isPrecededByCodeOrLink =
        prevChar === "!" ||
        prevChar === "]" ||
        prevChar === ")" ||
        (prevChar !== undefined && /\w/.test(prevChar));
      const isFootnote = text[i + 1] === "^";
      const isTaskCheckbox =
        /^\s*(?:[-*+]|\d+[.)])\s+$/.test(beforeOnLine) && /^\[[ xX]\]/.test(text.slice(i, i + 3));

      if (!isPrecededByCodeOrLink && !isFootnote && !isTaskCheckbox) {
        const closePos = findMatchingDelimiter(text, i, "[", "]");
        if (closePos !== -1) {
          const nextChar = text[closePos + 1];

          // Preserve Markdown links [label](url)
          if (nextChar === "(") {
            const urlEnd = findMatchingDelimiter(text, closePos + 1, "(", ")");
            if (urlEnd !== -1) {
              out += text.slice(i, urlEnd + 1);
              i = urlEnd + 1;
              continue;
            }
          }

          // Preserve reference links [label][ref] and link definitions [ref]: url
          if (nextChar === "[" || nextChar === ":") {
            out += text.slice(i, closePos + 1);
            i = closePos + 1;
            continue;
          }

          const lineEndRaw = text.indexOf("\n", closePos + 1);
          const lineEnd = lineEndRaw === -1 ? len : lineEndRaw;
          const afterOnLine = text.slice(closePos + 1, lineEnd);
          const isStandaloneBlock =
            /^(?:\s*>\s*)*[ \t]*$/.test(beforeOnLine) && /^[ \t]*$/.test(afterOnLine);

          if (isStandaloneBlock) {
            const inner = text.slice(i + 1, closePos).trim();
            if (isStandaloneSquareBracketLatex(inner)) {
              out += formatBlockMath(inner, beforeOnLine);
              i = closePos + 1;
              continue;
            }
          }
        }
      }

      out += "[";
      i += 1;
      continue;
    }

    out += text[i];
    i += 1;
  }

  return out;
}

/**
 * Normalizes AI-generated LaTeX delimiters (`\(...\)`, `\[...\]`, standalone `$$...$$`,
 * and standalone `[...]` blocks containing explicit LaTeX commands) into remark-math
 * delimiters while keeping fenced code blocks, inline code, links, and ordinary text intact.
 */
export function normalizeMathMarkdown(content: string): string {
  if (!content || (!content.includes("\\") && !content.includes("[") && !content.includes("$"))) {
    return content;
  }

  const lines = content.split("\n");
  const segments: string[] = [];
  let proseLines: string[] = [];
  let fenceLines: string[] = [];
  let openFence: { char: "`" | "~"; length: number } | null = null;

  const flushProse = () => {
    if (proseLines.length > 0) {
      segments.push(normalizeProseBlock(proseLines.join("\n")));
      proseLines = [];
    }
  };

  const flushFence = () => {
    if (fenceLines.length > 0) {
      segments.push(fenceLines.join("\n"));
      fenceLines = [];
    }
  };

  for (const line of lines) {
    const stripped = line.replace(/\r$/, "").replace(/^(?: {0,3}>)* {0,3}/, "");

    if (openFence === null) {
      const openMatch = stripped.match(/^(`{3,}|~{3,})(.*)$/);
      const marker = openMatch?.[1];
      const info = openMatch?.[2] ?? "";
      if (marker && !(marker[0] === "`" && info.includes("`"))) {
        flushProse();
        openFence = {
          char: marker[0] as "`" | "~",
          length: marker.length,
        };
        fenceLines.push(line);
        continue;
      }
      proseLines.push(line);
    } else {
      fenceLines.push(line);
      const closeMatch = stripped.match(/^(`+|~+)[ \t]*$/);
      const closeMarker = closeMatch?.[1];
      if (
        closeMarker &&
        closeMarker[0] === openFence.char &&
        closeMarker.length >= openFence.length
      ) {
        flushFence();
        openFence = null;
      }
    }
  }

  flushProse();
  flushFence();

  return segments.join("\n");
}
