import { describe, expect, test } from "bun:test";
import { neovimGridHeight } from "../src/layout";

describe("embedded Neovim editor height", () => {
  test("starts at one row and grows with displayed prompt rows", () => {
    expect(neovimGridHeight(1, 40)).toBe(1);
    expect(neovimGridHeight(2, 40)).toBe(2);
    expect(neovimGridHeight(7, 40)).toBe(7);
  });

  test("uses Pi's terminal-relative maximum before Neovim scrolls", () => {
    expect(neovimGridHeight(100, 40)).toBe(12);
    expect(neovimGridHeight(100, 10)).toBe(5);
    expect(neovimGridHeight(100, 100)).toBe(30);
  });

  test("keeps the configured minimum until content outgrows it", () => {
    expect(neovimGridHeight(1, 40, 4)).toBe(4);
    expect(neovimGridHeight(4, 40, 4)).toBe(4);
    expect(neovimGridHeight(5, 40, 4)).toBe(5);
    expect(neovimGridHeight(Number.NaN, 40, 4)).toBe(4);
  });

  test("caps the configured minimum at the terminal-relative maximum", () => {
    expect(neovimGridHeight(1, 40, 50)).toBe(12);
    expect(neovimGridHeight(1, 10, 50)).toBe(5);
  });

  test("normalizes invalid or empty measurements to one row", () => {
    expect(neovimGridHeight(0, 40)).toBe(1);
    expect(neovimGridHeight(Number.NaN, 40)).toBe(1);
  });
});
