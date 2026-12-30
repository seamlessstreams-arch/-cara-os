import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

// These pages put white writing on a dark background that comes from a style in
// globals.css. A style name that doesn't exist there fails silently: no error,
// just white writing on the app's cream. Nothing else would catch that.
const AUTH = path.resolve(__dirname, "..");
const css = readFileSync(path.resolve(AUTH, "../globals.css"), "utf8");

const pages = readdirSync(AUTH, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));

describe("the sign-in pages only use styles that exist", () => {
  it("finds the pages to check", () => {
    expect(pages).toEqual(expect.arrayContaining([
      path.join("login", "page.tsx"),
      path.join("reset-password", "page.tsx"),
    ]));
  });

  it.each(pages)("%s", (file) => {
    const source = readFileSync(path.join(AUTH, file), "utf8");
    const used = new Set(source.match(/(?<![\w-])mk-[a-z][\w-]*/g) ?? []);
    const missing = [...used].filter((name) => !new RegExp(`\\.${name}(?![\\w-])`).test(css));
    expect(missing).toEqual([]);
  });
});
