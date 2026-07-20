#!/usr/bin/env node
// CLI gdnorm - kanonikalizacja dashboardow Grafany. Zero runtime deps.
import { normalizeDashboard } from "./normalize.js";
import * as fs from "node:fs";
import * as path from "node:path";
import * as process from "node:process";
import { fileURLToPath } from "node:url";

interface CliOptions {
  files: string[];
  write: boolean;
  check: boolean;
  stripTop: string[];
  stripVariableCurrent: boolean;
  renumberPanels: boolean;
  sortTags: boolean;
}

function printHelp(): void {
  process.stdout.write(
    [
      "Usage: gdnorm [files...] [options]",
      "",
      "Normalize Grafana dashboard JSON for clean git diffs.",
      "",
      "Options:",
      "  --write                  Rewrite files in place when changed.",
      "  --check                  CI mode: list files that would change, exit 1 if any.",
      "  --keep <csv>             Remove these names from the default stripTop list.",
      "  --strip <csv>            Add these names to the stripTop list.",
      "  --no-renumber            Do not reassign panel ids sequentially.",
      "  --no-sort-tags           Do not sort top-level tags.",
      "  --keep-variable-current  Keep templating variable current values.",
      "  --help                   Show this help.",
      "  --version                Show version.",
      "",
      "No files: read stdin, write normalized JSON to stdout.",
      "Files without --write/--check: print normalized JSON of each file to stdout.",
      "",
      "Exit codes: 0 ok, 1 check found differences, 2 usage/IO/parse error.",
    ].join("\n") + "\n"
  );
}

function readVersion(): string {
  try {
    const pkgPath = fileURLToPath(new URL("../package.json", import.meta.url));
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { version?: string };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function parseArgs(argv: string[]): CliOptions | null {
  const opts: CliOptions = {
    files: [],
    write: false,
    check: false,
    stripTop: ["id", "version", "iteration"],
    stripVariableCurrent: true,
    renumberPanels: true,
    sortTags: true,
  };

  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else if (arg === "--version" || arg === "-v") {
      process.stdout.write(readVersion() + "\n");
      process.exit(0);
    } else if (arg === "--write") {
      opts.write = true;
    } else if (arg === "--check") {
      opts.check = true;
    } else if (arg === "--no-renumber") {
      opts.renumberPanels = false;
    } else if (arg === "--no-sort-tags") {
      opts.sortTags = false;
    } else if (arg === "--keep-variable-current") {
      opts.stripVariableCurrent = false;
    } else if (arg === "--keep") {
      i++;
      if (i >= argv.length) {
        process.stderr.write("gdnorm: --keep requires an argument\n");
        return null;
      }
      const names = argv[i].split(",").map((s) => s.trim()).filter(Boolean);
      opts.stripTop = opts.stripTop.filter((n) => !names.includes(n));
    } else if (arg === "--strip") {
      i++;
      if (i >= argv.length) {
        process.stderr.write("gdnorm: --strip requires an argument\n");
        return null;
      }
      const names = argv[i].split(",").map((s) => s.trim()).filter(Boolean);
      for (const n of names) {
        if (!opts.stripTop.includes(n)) opts.stripTop.push(n);
      }
    } else if (arg.startsWith("--")) {
      process.stderr.write(`gdnorm: unknown option: ${arg}\n`);
      return null;
    } else {
      opts.files.push(arg);
    }
    i++;
  }

  if (opts.write && opts.check) {
    process.stderr.write("gdnorm: --write and --check are mutually exclusive\n");
    return null;
  }

  return opts;
}

// Rekurencyjnie zbiera pliki *.json z katalogow.
function collectFiles(files: string[], out: string[]): void {
  for (const f of files) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(f);
    } catch (e) {
      process.stderr.write(`gdnorm: cannot stat ${f}: ${(e as Error).message}\n`);
      continue;
    }
    if (stat.isDirectory()) {
      try {
        const entries = fs.readdirSync(f, { withFileTypes: true });
        const subs: string[] = [];
        for (const e of entries) {
          if (e.isDirectory()) {
            subs.push(path.join(f, e.name));
          } else if (e.isFile() && e.name.endsWith(".json")) {
            out.push(path.join(f, e.name));
          }
        }
        collectFiles(subs, out);
      } catch (e) {
        process.stderr.write(`gdnorm: cannot read dir ${f}: ${(e as Error).message}\n`);
      }
    } else if (stat.isFile()) {
      out.push(f);
    }
  }
}

function main(): number {
  const argv = process.argv.slice(2);
  const opts = parseArgs(argv);
  if (!opts) return 2;

  const normalizeOpts = {
    stripTop: opts.stripTop,
    stripVariableCurrent: opts.stripVariableCurrent,
    renumberPanels: opts.renumberPanels,
    sortTags: opts.sortTags,
  };

  let hadError = false;
  let anyChanged = false;

  // --write/--check wymagaja plikow - stdin nie ma czego nadpisac, a ciche
  // zignorowanie flagi byloby myle w CI.
  if (opts.files.length === 0 && (opts.write || opts.check)) {
    process.stderr.write("gdnorm: --write and --check require file arguments\n");
    return 2;
  }

  // Tryb stdin: brak plikow.
  if (opts.files.length === 0) {
    let data: string;
    try {
      data = fs.readFileSync(0, "utf8");
    } catch (e) {
      process.stderr.write(`gdnorm: cannot read stdin: ${(e as Error).message}\n`);
      return 2;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch (e) {
      process.stderr.write(`gdnorm: invalid JSON on stdin: ${(e as Error).message}\n`);
      return 2;
    }
    try {
      const result = normalizeDashboard(parsed, normalizeOpts);
      process.stdout.write(result.json);
    } catch (e) {
      process.stderr.write(`gdnorm: normalize error on stdin: ${(e as Error).message}\n`);
      return 2;
    }
    return 0;
  }

  const files: string[] = [];
  collectFiles(opts.files, files);

  for (const file of files) {
    let data: string;
    try {
      data = fs.readFileSync(file, "utf8");
    } catch (e) {
      process.stderr.write(`gdnorm: cannot read ${file}: ${(e as Error).message}\n`);
      hadError = true;
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch (e) {
      process.stderr.write(`gdnorm: invalid JSON in ${file}: ${(e as Error).message}\n`);
      hadError = true;
      continue;
    }
    let result;
    try {
      result = normalizeDashboard(parsed, normalizeOpts);
    } catch (e) {
      process.stderr.write(`gdnorm: normalize error in ${file}: ${(e as Error).message}\n`);
      hadError = true;
      continue;
    }

    // Porownanie z surowa trescia pliku, nie result.changed: biblioteka dostaje
    // sparsowany obiekt i nie widzi roznic w kolejnosci kluczy/wcieciach/CRLF,
    // a wlasnie te roznice --check/--write maja wylapywac.
    const fileChanged = result.json !== data;

    if (opts.check) {
      if (fileChanged) {
        anyChanged = true;
        process.stdout.write(`would change: ${file}\n`);
      }
    } else if (opts.write) {
      if (fileChanged) {
        try {
          fs.writeFileSync(file, result.json);
          process.stdout.write(`normalized: ${file}\n`);
        } catch (e) {
          process.stderr.write(`gdnorm: cannot write ${file}: ${(e as Error).message}\n`);
          hadError = true;
        }
      }
    } else {
      process.stdout.write(result.json);
    }
  }

  if (hadError) return 2;
  if (opts.check && anyChanged) return 1;
  return 0;
}

const exitCode = main();
process.exit(exitCode);
