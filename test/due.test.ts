import { describe, expect, it } from "vitest";
import { classifyDue, daysBetween, formatGermanDate, isDueSoon, todayLocal } from "../src/lib/due.js";

describe("daysBetween", () => {
  it("computes positive, zero and negative deltas", () => {
    expect(daysBetween("2026-08-01", "2026-08-11")).toBe(10);
    expect(daysBetween("2026-08-11", "2026-08-11")).toBe(0);
    expect(daysBetween("2026-08-15", "2026-08-11")).toBe(-4);
  });

  it("crosses month and year boundaries", () => {
    expect(daysBetween("2026-12-31", "2027-01-02")).toBe(2);
    expect(daysBetween("2025-12-31", "2026-01-01")).toBe(1);
  });

  it("rejects malformed dates", () => {
    expect(() => daysBetween("01.08.2026", "2026-08-11")).toThrow();
    expect(() => daysBetween("2026-08-11", "nope")).toThrow();
  });
});

describe("classifyDue", () => {
  it("marks overdue items", () => {
    expect(classifyDue("2026-08-05", "2026-08-11")).toEqual({
      overdue: true,
      daysUntilDue: -6,
    });
  });

  it("marks items due today", () => {
    expect(classifyDue("2026-08-11", "2026-08-11")).toEqual({
      overdue: false,
      daysUntilDue: 0,
    });
  });

  it("marks future items", () => {
    expect(classifyDue("2026-08-20", "2026-08-11")).toEqual({
      overdue: false,
      daysUntilDue: 9,
    });
  });
});

describe("isDueSoon", () => {
  it("includes overdue items regardless of window", () => {
    expect(isDueSoon("2026-07-01", "2026-08-11", 0)).toBe(true);
  });

  it("includes items due within the window inclusive", () => {
    expect(isDueSoon("2026-08-14", "2026-08-11", 3)).toBe(true);
    expect(isDueSoon("2026-08-15", "2026-08-11", 3)).toBe(false);
  });
});

describe("formatGermanDate", () => {
  it("formats ISO as DD.MM.YYYY", () => {
    expect(formatGermanDate("2026-08-05")).toBe("05.08.2026");
  });

  it("rejects malformed dates", () => {
    expect(() => formatGermanDate("05.08.2026")).toThrow();
  });
});

describe("todayLocal", () => {
  it("uses local timezone components", () => {
    const now = new Date(2026, 7, 5, 23, 59, 0);
    expect(todayLocal(now)).toBe("2026-08-05");
  });
});
