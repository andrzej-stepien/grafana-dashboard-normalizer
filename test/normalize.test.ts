import { describe, it, expect } from "vitest";
import { normalizeDashboard } from "../src/index.js";

// Messy dashboard: nieposortowane klucze, id/version/iteration, templating z current,
// row z zagniezdzonymi panelami, nieposortowane tags.
const messy = {
  tags: ["z", "a", "m"],
  title: "My Dashboard",
  id: 42,
  version: 7,
  iteration: 1234567890,
  templating: {
    list: [
      { name: "ds", type: "datasource", current: { text: "Prometheus", value: "Prometheus" } },
      { name: "env", type: "query", current: { text: "prod", value: "prod" } },
    ],
  },
  panels: [
    {
      id: 99,
      type: "row",
      title: "Row 1",
      panels: [
        { id: 5, type: "stat", title: "Nested 1" },
        { id: 3, type: "stat", title: "Nested 2" },
      ],
    },
    { id: 10, type: "stat", title: "Top panel" },
  ],
};

describe("normalizeDashboard", () => {
  it("sorts keys alphabetically (deep)", () => {
    const r = normalizeDashboard(messy);
    const obj = JSON.parse(r.json);
    const topKeys = Object.keys(obj);
    expect(topKeys).toEqual([...topKeys].sort());
    const rowKeys = Object.keys(obj.panels[0]);
    expect(rowKeys).toEqual([...rowKeys].sort());
  });

  it("strips default top-level fields (id, version, iteration)", () => {
    const r = normalizeDashboard(messy);
    const obj = JSON.parse(r.json);
    expect(obj).not.toHaveProperty("id");
    expect(obj).not.toHaveProperty("version");
    expect(obj).not.toHaveProperty("iteration");
  });

  it("strips templating variable current by default", () => {
    const r = normalizeDashboard(messy);
    const obj = JSON.parse(r.json);
    for (const v of obj.templating.list) {
      expect(v).not.toHaveProperty("current");
    }
  });

  it("keeps current when stripVariableCurrent=false", () => {
    const r = normalizeDashboard(messy, { stripVariableCurrent: false });
    const obj = JSON.parse(r.json);
    expect(obj.templating.list[0]).toHaveProperty("current");
  });

  it("renumbers panels sequentially, depth-first, rows included", () => {
    const r = normalizeDashboard(messy);
    const obj = JSON.parse(r.json);
    expect(obj.panels[0].id).toBe(1); // row
    expect(obj.panels[0].panels[0].id).toBe(2); // nested 1
    expect(obj.panels[0].panels[1].id).toBe(3); // nested 2
    expect(obj.panels[1].id).toBe(4); // top panel
  });

  it("sorts tags lexicographically", () => {
    const r = normalizeDashboard(messy);
    const obj = JSON.parse(r.json);
    expect(obj.tags).toEqual(["a", "m", "z"]);
  });

  it("is idempotent", () => {
    const r1 = normalizeDashboard(messy);
    const r2 = normalizeDashboard(JSON.parse(r1.json));
    expect(r2.json).toBe(r1.json);
    expect(r2.changed).toBe(false);
  });

  it("sets changed=true when input differs from canonical", () => {
    const r = normalizeDashboard(messy);
    expect(r.changed).toBe(true);
  });

  it("sets changed=false when input is already canonical", () => {
    const canonical = normalizeDashboard(messy);
    const r = normalizeDashboard(JSON.parse(canonical.json));
    expect(r.changed).toBe(false);
  });

  it("throws TypeError for non-object input", () => {
    expect(() => normalizeDashboard(null)).toThrow(TypeError);
    expect(() => normalizeDashboard([])).toThrow(TypeError);
    expect(() => normalizeDashboard("foo")).toThrow(TypeError);
    expect(() => normalizeDashboard(42)).toThrow(TypeError);
    expect(() => normalizeDashboard(undefined)).toThrow(TypeError);
  });

  it("preserves special JSON keys like __proto__ without prototype pollution", () => {
    const input = JSON.parse('{"b": 1, "__proto__": {"polluted": true}, "a": 2}');
    const r = normalizeDashboard(input);
    // Klucz przetrwal serializacje i jest posortowany razem z reszta.
    expect(r.json).toBe('{\n  "__proto__": {\n    "polluted": true\n  },\n  "a": 2,\n  "b": 1\n}\n');
    // Zaden obiekt nie zostal zatruty.
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect((r.dashboard as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("handles empty panels array as no-op", () => {
    const r = normalizeDashboard({ panels: [] });
    expect(JSON.parse(r.json).panels).toEqual([]);
  });

  it("respects custom stripTop", () => {
    const r = normalizeDashboard(messy, { stripTop: ["version"] });
    const obj = JSON.parse(r.json);
    expect(obj).toHaveProperty("id");
    expect(obj).not.toHaveProperty("version");
    // stripTop REPLACES the default list, so iteration must survive
    expect(obj).toHaveProperty("iteration");
  });

  it("can disable renumber", () => {
    const r = normalizeDashboard(messy, { renumberPanels: false });
    const obj = JSON.parse(r.json);
    expect(obj.panels[0].id).toBe(99);
    expect(obj.panels[0].panels[0].id).toBe(5);
  });

  it("can disable sortTags", () => {
    const r = normalizeDashboard(messy, { sortTags: false });
    const obj = JSON.parse(r.json);
    expect(obj.tags).toEqual(["z", "a", "m"]);
  });

  it("serializes with 2-space indent and trailing newline (LF)", () => {
    const r = normalizeDashboard({ b: 1, a: 2 });
    expect(r.json.endsWith("\n")).toBe(true);
    expect(r.json).not.toContain("\r");
    expect(r.json).toContain("\n  ");
    const obj = JSON.parse(r.json);
    expect(obj).toEqual({ a: 2, b: 1 });
  });

  it("handles dashboard without panels/templating/tags", () => {
    const r = normalizeDashboard({ title: "x", schemaVersion: 1 });
    expect(r.changed).toBe(false);
    const obj = JSON.parse(r.json);
    expect(Object.keys(obj)).toEqual(["schemaVersion", "title"]);
  });
});
