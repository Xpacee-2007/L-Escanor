import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MessageResponse } from "@/components/ai-elements/message";
import { normalizeMathMarkdown } from "@/lib/l-escanor-math";

describe("normalizeMathMarkdown", () => {
  it("converts inline \\(...\\) and block \\[...\\] delimiters", () => {
    expect(normalizeMathMarkdown("Inline \\(x^2 + 1\\) here.")).toBe("Inline $x^2 + 1$ here.");

    expect(normalizeMathMarkdown("\\[\nE = mc^2\n\\]")).toBe("$$\nE = mc^2\n$$");

    expect(normalizeMathMarkdown("\\[ E = mc^2 \\]")).toBe("$$\nE = mc^2\n$$");
  });

  it("promotes standalone single-line $$...$$ to display math", () => {
    expect(normalizeMathMarkdown("$$\\frac{1}{2}$$")).toBe("$$\n\\frac{1}{2}\n$$");
  });

  it("handles bare square-bracket equations conservatively (LaTeX commands only)", () => {
    expect(normalizeMathMarkdown("[ \\frac{1}{2} ]")).toBe("$$\n\\frac{1}{2}\n$$");
    expect(normalizeMathMarkdown("[\nx = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n]")).toBe(
      "$$\nx = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n$$",
    );

    // Plain square-bracket text without LaTeX commands must stay untouched
    expect(normalizeMathMarkdown("[ E = mc^2 ]")).toBe("[ E = mc^2 ]");
    expect(normalizeMathMarkdown("[status = ok]")).toBe("[status = ok]");
    expect(normalizeMathMarkdown("[1, 2, 3]")).toBe("[1, 2, 3]");
    expect(normalizeMathMarkdown("[Note: check value]")).toBe("[Note: check value]");
    expect(normalizeMathMarkdown("See [0, 1] and arr[0] and [1].")).toBe(
      "See [0, 1] and arr[0] and [1].",
    );
  });

  it("preserves code blocks, inline code, links, footnotes, and task lists", () => {
    const md = [
      "```latex",
      "\\[ E = mc^2 \\]",
      "\\( x^2 \\)",
      "[ \\frac{1}{2} ]",
      "```",
      "",
      "Inline code `\\[a + b\\]` and `\\(x\\)`.",
      "",
      "Link [example](https://example.com/\\(a\\)) and [^1].",
      "",
      "- [ ] todo",
      "- [x] done",
    ].join("\n");

    expect(normalizeMathMarkdown(md)).toBe(md);
  });

  it("keeps \\[...\\] inside Markdown table rows as inline math", () => {
    expect(normalizeMathMarkdown("| Formula | \\[ \\frac{a}{b} \\] |")).toBe(
      "| Formula | $\\frac{a}{b}$ |",
    );
  });
});

describe("MessageResponse math rendering", () => {
  it("renders inline $...$ and \\(...\\) with KaTeX", () => {
    const { container } = render(
      <MessageResponse>{"Inline $x^2 + 1$ and \\(a + b = c\\)."}</MessageResponse>,
    );

    const katexElements = container.querySelectorAll(".katex");
    expect(katexElements.length).toBe(2);
    expect(container.querySelectorAll(".katex-display").length).toBe(0);
    expect(container.textContent).not.toContain("$x^2 + 1$");
    expect(container.textContent).not.toContain("\\(a + b = c\\)");
  });

  it("renders block $$...$$, \\[...\\], and LaTeX [ ... ] equations in display mode", () => {
    const markdown = [
      "$$\\frac{1}{2}$$",
      "",
      "\\[ E = mc^2 \\]",
      "",
      "[ \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a} ]",
    ].join("\n");

    const { container } = render(<MessageResponse>{markdown}</MessageResponse>);

    const displayBlocks = container.querySelectorAll(".katex-display");
    expect(displayBlocks.length).toBe(3);
  });

  it("does not render ordinary square-bracket text or code blocks as KaTeX", () => {
    const markdown = [
      "[ E = mc^2 ]",
      "",
      "[status = ok]",
      "",
      "Values in [0, 1] and arr[0].",
      "",
      "Inline `\\[x^2\\]` and `\\(y^2\\)`.",
      "",
      "```ts",
      "const items = [1, 2, 3];",
      "```",
    ].join("\n");

    const { container } = render(<MessageResponse>{markdown}</MessageResponse>);

    expect(container.querySelectorAll(".katex").length).toBe(0);
    expect(container.textContent).toContain("[ E = mc^2 ]");
    expect(container.textContent).toContain("[status = ok]");
    expect(container.textContent).toContain("[0, 1]");
    expect(container.textContent).toContain("arr[0]");
    expect(container.querySelectorAll("code").length).toBeGreaterThanOrEqual(2);
  });

  it("preserves tables, lists, links, and partial streaming inputs", () => {
    const markdown = [
      "| Name | Math |",
      "| --- | --- |",
      "| Half | \\(\\frac{1}{2}\\) |",
      "",
      "- Item one with $x^2$",
      "- [Link](https://example.com)",
    ].join("\n");

    const { container } = render(<MessageResponse>{markdown}</MessageResponse>);

    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelector("ul")).not.toBeNull();
    const link = container.querySelector('[data-streamdown="link"]');
    expect(link).not.toBeNull();
    expect(link?.textContent).toBe("Link");
    expect(container.querySelectorAll(".katex").length).toBe(2);

    // Partial streaming bracket input should not throw or drop text
    const { container: streaming } = render(
      <MessageResponse>{"Computing \\[\\frac{1}{2"}</MessageResponse>,
    );
    expect(streaming.textContent).toContain("Computing");
  });
});
