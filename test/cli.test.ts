import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, "../dist/cli.js");

function makeTmpFile(content: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gdnorm-"));
  const file = path.join(dir, "dash.json");
  fs.writeFileSync(file, content);
  return file;
}

function runCli(args: string[], input?: string) {
  return spawnSync("node", [cliPath, ...args], {
    encoding: "utf8",
    input,
  });
}

describe("gdnorm CLI", () => {
  it("prints normalized JSON to stdout for a file", () => {
    const file = makeTmpFile(JSON.stringify({ b: 1, a: 2, id: 5 }));
    const res = runCli([file]);
    expect(res.status).toBe(0);
    const obj = JSON.parse(res.stdout);
    expect(Object.keys(obj)).toEqual(["a", "b"]);
    expect(obj).not.toHaveProperty("id");
  });

  it("errors with exit 2 when --write or --check is used without files", () => {
    for (const flag of ["--write", "--check"]) {
      const res = runCli([flag], JSON.stringify({ a: 1 }));
      expect(res.status).toBe(2);
      expect(res.stderr).toContain("require file arguments");
    }
  });

  it("reads stdin and writes normalized JSON to stdout", () => {
    const res = runCli([], JSON.stringify({ b: 1, a: 2, id: 5 }));
    expect(res.status).toBe(0);
    const obj = JSON.parse(res.stdout);
    expect(Object.keys(obj)).toEqual(["a", "b"]);
    expect(obj).not.toHaveProperty("id");
  });

  it("writes in place with --write and prints normalized: <file>", () => {
    const file = makeTmpFile(JSON.stringify({ b: 1, a: 2, id: 5 }));
    const res = runCli(["--write", file]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("normalized:");
    const written = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(Object.keys(written)).toEqual(["a", "b"]);
    expect(written).not.toHaveProperty("id");
  });

  it("--check flags files that differ only in key order / formatting", () => {
    // Semantycznie "czysty" dashboard, ale nieposortowane klucze i brak wciec -
    // result.changed tego nie widzi (biblioteka dostaje sparsowany obiekt),
    // CLI musi porownywac z surowa trescia pliku.
    const file = makeTmpFile('{"b": 1, "a": 2}');
    const res = runCli(["--check", file]);
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("would change:");
    const resWrite = runCli(["--write", file]);
    expect(resWrite.status).toBe(0);
    expect(resWrite.stdout).toContain("normalized:");
    expect(fs.readFileSync(file, "utf8")).toBe(JSON.stringify({ a: 2, b: 1 }, null, 2) + "\n");
  });

  it("does not rewrite unchanged files with --write", () => {
    const canonical = JSON.stringify({ a: 1, b: 2 }, null, 2) + "\n";
    const file = makeTmpFile(canonical);
    const res = runCli(["--write", file]);
    expect(res.status).toBe(0);
    expect(res.stdout).not.toContain("normalized:");
  });

  it("--check exits 1 when changes are needed", () => {
    const file = makeTmpFile(JSON.stringify({ b: 1, a: 2, id: 5 }));
    const res = runCli(["--check", file]);
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("would change");
  });

  it("--check exits 0 when no changes needed", () => {
    const canonical = JSON.stringify({ a: 1, b: 2 }, null, 2) + "\n";
    const file = makeTmpFile(canonical);
    const res = runCli(["--check", file]);
    expect(res.status).toBe(0);
  });

  it("--write and --check together is an error (exit 2)", () => {
    const file = makeTmpFile(JSON.stringify({ a: 1 }));
    const res = runCli(["--write", "--check", file]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("mutually exclusive");
  });

  it("--keep keeps specified top-level fields", () => {
    const file = makeTmpFile(JSON.stringify({ id: 5, a: 1 }));
    const res = runCli(["--keep", "id", file]);
    expect(res.status).toBe(0);
    const obj = JSON.parse(res.stdout);
    expect(obj).toHaveProperty("id");
    expect(obj.id).toBe(5);
  });

  it("--strip adds top-level fields to strip", () => {
    const file = makeTmpFile(JSON.stringify({ foo: 1, a: 2 }));
    const res = runCli(["--strip", "foo", file]);
    expect(res.status).toBe(0);
    const obj = JSON.parse(res.stdout);
    expect(obj).not.toHaveProperty("foo");
  });

  it("--no-renumber keeps original panel ids", () => {
    const file = makeTmpFile(JSON.stringify({ panels: [{ id: 7, title: "x" }] }));
    const res = runCli(["--no-renumber", file]);
    expect(res.status).toBe(0);
    const obj = JSON.parse(res.stdout);
    expect(obj.panels[0].id).toBe(7);
  });

  it("--no-sort-tags keeps original tag order", () => {
    const file = makeTmpFile(JSON.stringify({ tags: ["z", "a"] }));
    const res = runCli(["--no-sort-tags", file]);
    expect(res.status).toBe(0);
    const obj = JSON.parse(res.stdout);
    expect(obj.tags).toEqual(["z", "a"]);
  });

  it("--keep-variable-current keeps templating current", () => {
    const file = makeTmpFile(
      JSON.stringify({ templating: { list: [{ name: "x", current: { value: "a" } }] } })
    );
    const res = runCli(["--keep-variable-current", file]);
    expect(res.status).toBe(0);
    const obj = JSON.parse(res.stdout);
    expect(obj.templating.list[0]).toHaveProperty("current");
  });

  it("exits 2 on invalid JSON", () => {
    const file = makeTmpFile("{ not valid json");
    const res = runCli([file]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("invalid JSON");
  });

  it("exits 2 on unknown option", () => {
    const res = runCli(["--bogus"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("unknown option");
  });

  it("recurses directories for *.json files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gdnorm-dir-"));
    fs.writeFileSync(path.join(dir, "a.json"), JSON.stringify({ b: 1, a: 2, id: 1 }));
    const res = runCli([dir]);
    expect(res.status).toBe(0);
    const obj = JSON.parse(res.stdout);
    expect(Object.keys(obj)).toEqual(["a", "b"]);
  });

  it("--version prints version", () => {
    const res = runCli(["--version"]);
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
