import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

test("final AI Markdown renders headings, emphasis, lists, and tables", () => {
  const answer = [
    "### Executive Summary",
    "",
    "Verified **revenue** is $120.",
    "",
    "- Review the available period data.",
    "",
    "| Severity tier | Domain | Area type | Area name | Metric | Value | Comparison | Period |",
    "|---|---|---|---|---|---:|---|---|",
    "| Tier 1: threshold breach | Sales | Department | Marketing | Target attainment | 97.9% | Assigned target: 100% | 2026-09 |",
  ].join("\n");
  const html = renderToStaticMarkup(React.createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, answer));
  assert.match(html, /<h3>Executive Summary<\/h3>/);
  assert.match(html, /<strong>revenue<\/strong>/);
  assert.match(html, /<ul>/);
  assert.match(html, /<table>/);
  assert.match(html, /<th>Area type<\/th>/);
  assert.match(html, /<th>Severity tier<\/th>/);
  assert.match(html, /<td>Department<\/td><td>Marketing<\/td>/);
  assert.match(html, /<td>2026-09<\/td>/);
});
