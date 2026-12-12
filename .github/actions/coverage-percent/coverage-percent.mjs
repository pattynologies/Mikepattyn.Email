#!/usr/bin/env node
import { appendFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function coberturaLines(xml) {
  const covered = xml.match(/\blines-covered="(\d+)"/);
  const valid = xml.match(/\blines-valid="(\d+)"/);
  if (!covered || !valid) throw new Error('Cobertura document has no line totals.');
  return { covered: Number(covered[1]), valid: Number(valid[1]) };
}

export function findCoberturaFiles(root) {
  const found = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory)) {
      const path = join(directory, entry);
      const stat = statSync(path);
      if (stat.isDirectory()) {
        visit(path);
        continue;
      }
      if (entry === 'coverage.cobertura.xml') found.push(path);
    }
  };
  visit(root);
  return found;
}

export function lineRate(report, kind) {
  if (kind === 'istanbul-summary') {
    const summary = JSON.parse(report);
    const lines = summary?.total?.lines;
    if (Number.isFinite(lines?.covered) && Number.isFinite(lines?.total) && lines.total > 0) {
      return lines.covered / lines.total;
    }
    const pct = lines?.pct;
    if (!Number.isFinite(pct)) {
      throw new Error('Istanbul json-summary has no total.lines.pct.');
    }
    return pct / 100;
  }
  if (kind === 'cobertura') {
    const { covered, valid } = coberturaLines(report);
    if (valid === 0) throw new Error('Cobertura documents contain no lines.');
    return covered / valid;
  }
  if (kind === 'coverage-py') {
    const totals = JSON.parse(report)?.totals;
    const covered = totals?.covered_lines;
    const statements = totals?.num_statements;
    if (!Number.isFinite(covered) || !Number.isFinite(statements) || statements === 0) {
      throw new Error('coverage.py JSON has no totals.covered_lines / totals.num_statements.');
    }
    return covered / statements;
  }
  throw new Error(`Unknown coverage kind ${kind}.`);
}

export function coveragePercent(report, kind) {
  return Math.round(lineRate(report, kind) * 100);
}

export function assertNoRegression(measured, baseline, epsilon = 0.0001) {
  if (!Number.isFinite(measured) || !Number.isFinite(baseline)) {
    return { ok: false, message: 'Coverage baseline and measurement must be numbers.' };
  }
  if (measured + epsilon < baseline) {
    return {
      ok: false,
      message: `Line coverage ${measured} is below baseline ${baseline}.`,
    };
  }
  return { ok: true, improved: measured > baseline + epsilon };
}

export function gateFromFiles({ report, kind, baseline }) {
  const measured = lineRate(report, kind);
  const lineRateBaseline = JSON.parse(baseline).lineRate;
  return assertNoRegression(measured, lineRateBaseline);
}

export function lineRateFromPath(reportPath, kind, read = readFileSync) {
  const stat = statSync(reportPath);
  if (kind === 'cobertura' && stat.isDirectory()) {
    const files = findCoberturaFiles(reportPath);
    if (files.length === 0) throw new Error('No Cobertura files were found.');
    const totals = files
      .map((file) => coberturaLines(read(file, 'utf8')))
      .reduce(
        (sum, item) => ({
          covered: sum.covered + item.covered,
          valid: sum.valid + item.valid,
        }),
        { covered: 0, valid: 0 },
      );
    if (totals.valid === 0) throw new Error('Cobertura documents contain no lines.');
    return totals.covered / totals.valid;
  }
  return lineRate(read(reportPath, 'utf8'), kind);
}

export function main(env = process.env, write = console.log) {
  const reportPath = env.COVERAGE_REPORT;
  const kind = env.COVERAGE_KIND;
  if (!reportPath || !kind) {
    throw new Error('COVERAGE_REPORT and COVERAGE_KIND are required.');
  }
  const measured = lineRateFromPath(reportPath, kind);
  const percent = Math.round(measured * 100);
  if (env.COVERAGE_BASELINE) {
    const baseline = JSON.parse(readFileSync(env.COVERAGE_BASELINE, 'utf8')).lineRate;
    const gated = assertNoRegression(measured, baseline);
    if (!gated.ok) {
      console.error(gated.message);
      return { percent, status: 1, message: gated.message };
    }
    write(
      gated.improved
        ? `Line coverage ${measured} is above baseline ${baseline}. Raise coverage-baseline.json.`
        : `Line coverage ${measured} meets baseline ${baseline}.`,
    );
  }
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `percent=${percent}\n`);
  }
  write(`percent=${percent}`);
  return { percent, status: 0 };
}

function isDirectRun(metaUrl) {
  const entry = process.argv[1];
  if (!entry) return false;
  return pathToFileURL(resolve(entry)).href === metaUrl;
}

if (isDirectRun(import.meta.url)) {
  try {
    const result = main();
    process.exit(result.status ?? 0);
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}
