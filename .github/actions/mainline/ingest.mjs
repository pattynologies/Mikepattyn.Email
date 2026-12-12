#!/usr/bin/env node
/**
 * Build and POST a frozen Mainline ingest body from this workflow run.
 * The board stores that POST; it does not list GitHub Actions runs.
 */
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export const DEFAULT_INGEST_URL = 'https://api.mainline.pattynologies.com/api/mainline/ingest';
export const PHASES = Object.freeze(['start', 'check', 'finish']);

export function emptyToNull(value) {
  if (value == null) return null;
  const text = String(value);
  return text.trim() === '' ? null : text;
}

export function buildHtmlUrl(serverUrl, repository, runId) {
  const base = String(serverUrl ?? '').replace(/\/+$/, '');
  return `${base}/${repository}/actions/runs/${runId}`;
}

export function parseNeeds(raw) {
  if (raw == null || raw === '') return {};
  if (typeof raw === 'object') return raw;
  return JSON.parse(String(raw));
}

export function needsResults(needs) {
  if (!needs || typeof needs !== 'object' || Array.isArray(needs)) return [];
  const results = [];
  for (const value of Object.values(needs)) {
    if (typeof value === 'string') {
      results.push(value);
      continue;
    }
    if (value && typeof value === 'object' && typeof value.result === 'string') {
      results.push(value.result);
    }
  }
  return results;
}

export function rollupFinishOutcome(needs) {
  const results = needsResults(needs);
  if (results.some((value) => value === 'failure')) return 'failure';
  if (results.some((value) => value === 'cancelled')) return 'cancelled';
  if (results.length > 0 && results.every((value) => value === 'skipped')) return 'skipped';
  return 'success';
}

export function buildIngestBody(input) {
  const phase = input.phase;
  const body = {
    phase,
    repository: input.repository,
    workflow: input.workflow,
    workflowRef: input.workflowRef,
    event: input.event,
    headBranch: input.headBranch,
    baseRef: emptyToNull(input.baseRef),
    sha: input.sha,
    runId: String(input.runId),
    runAttempt: String(input.runAttempt),
    htmlUrl: buildHtmlUrl(input.serverUrl, input.repository, input.runId),
    reportedAt: input.reportedAt ?? new Date().toISOString(),
  };
  if (phase === 'check') {
    body.bucket = input.bucket;
    body.outcome = input.outcome;
  }
  if (phase === 'finish') {
    body.outcome = rollupFinishOutcome(input.needs ?? {});
  }
  const environment = emptyToNull(input.environment);
  if (environment) {
    body.environment = environment;
  }
  const coverage = parseCoverage(input.coverage);
  if (coverage != null) {
    body.coverage = coverage;
  }
  return body;
}

export function parseCoverage(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (text === '') return null;
  const parsed = Number(text);
  if (!Number.isInteger(parsed)) return null;
  return parsed;
}

export async function postIngest({ url, token, body, fetchImpl = fetch }) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const status = Number(response.status);
  if (status < 200 || status >= 300) {
    const text = typeof response.text === 'function' ? await response.text() : '';
    const error = new Error(`Mainline ingest failed with HTTP ${status}`);
    error.status = status;
    error.body = text;
    throw error;
  }
  return response;
}

export async function main(env = process.env, options = {}) {
  const error = options.error ?? ((line) => process.stderr.write(`${line}\n`));
  const token = env.MAINLINE_TOKEN;
  if (!token) {
    error('token is required');
    return 1;
  }

  const phase = env.MAINLINE_PHASE;
  if (!phase || !PHASES.includes(phase)) {
    error('phase must be start, check, or finish');
    return 1;
  }

  let needs;
  try {
    needs = parseNeeds(env.MAINLINE_NEEDS);
  } catch {
    error('needs must be JSON');
    return 1;
  }

  const body = buildIngestBody({
    phase,
    repository: env.MAINLINE_REPOSITORY,
    workflow: env.MAINLINE_WORKFLOW,
    workflowRef: env.MAINLINE_WORKFLOW_REF,
    event: env.MAINLINE_EVENT,
    headBranch: env.MAINLINE_HEAD_BRANCH,
    baseRef: env.MAINLINE_BASE_REF,
    sha: env.MAINLINE_SHA,
    runId: env.MAINLINE_RUN_ID,
    runAttempt: env.MAINLINE_RUN_ATTEMPT,
    serverUrl: env.MAINLINE_SERVER_URL,
    reportedAt: env.MAINLINE_REPORTED_AT,
    bucket: env.MAINLINE_BUCKET,
    outcome: env.MAINLINE_OUTCOME,
    environment: env.MAINLINE_ENVIRONMENT,
    coverage: env.MAINLINE_COVERAGE,
    needs,
  });

  try {
    await postIngest({
      url: env.MAINLINE_URL || DEFAULT_INGEST_URL,
      token,
      body,
      fetchImpl: options.fetch ?? fetch,
    });
    return 0;
  } catch (err) {
    error(err.message || String(err));
    if (err.body) error(String(err.body));
    return 1;
  }
}

function isDirectRun(metaUrl) {
  const entry = process.argv[1];
  if (!entry) return false;
  return pathToFileURL(resolve(entry)).href === metaUrl;
}

if (isDirectRun(import.meta.url)) {
  main()
    .then((code) => process.exit(code ?? 0))
    .catch((err) => {
      console.error(err.message || err);
      process.exit(1);
    });
}
