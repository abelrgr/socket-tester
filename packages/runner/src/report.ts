import type { RunResult, StepResult } from '@socket-tester/schema';

export interface FileResult extends RunResult {
  file: string;
}

const seconds = (ms: number) => `${(ms / 1_000).toFixed(2)}s`;
const WORDS: Record<StepResult['kind'], string> = {
  send: 'Send',
  expect: 'Expect',
  'expect-none': 'Never',
  network: 'Network',
  wait: 'Wait',
};

export function textReport(results: FileResult[], colors: boolean): string {
  const paint = (code: number, text: string) => (colors ? `\u001b[${code}m${text}\u001b[0m` : text);
  const lines: string[] = [];
  for (const result of results) {
    const mark = result.status === 'passed' ? paint(32, 'PASS') : paint(31, 'FAIL');
    lines.push(`${mark}  ${result.name}  ${paint(2, `${result.file}, ${seconds(result.ms)}`)}`);
    if (result.problem) lines.push(`      ${paint(31, result.problem)}`);
    if (result.status === 'passed') continue;
    for (const [index, step] of result.steps.entries()) {
      const state = { passed: paint(32, 'ok  '), failed: paint(31, 'FAIL'), skipped: paint(2, 'skip') }[
        step.status as 'passed'
      ];
      lines.push(`      ${state}  ${index + 1}. ${WORDS[step.kind]}  ${step.title}`);
      if (step.message) lines.push(`            ${paint(31, step.message)}`);
    }
  }
  const failed = results.filter((one) => one.status !== 'passed').length;
  const total = `${results.length} ${results.length === 1 ? 'scenario' : 'scenarios'}`;
  lines.push('', failed === 0 ? paint(32, `${total} passed`) : paint(31, `${failed} of ${total} failed`));
  return `${lines.join('\n')}\n`;
}

const xml = (text: string) =>
  text
    // XML has no way to write most control characters, not even escaped.
    // biome-ignore lint/suspicious/noControlCharactersInRegex: those are the ones to take out
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** What GitHub, GitLab, Jenkins and the others read. */
export function junitReport(results: FileResult[]): string {
  const time = (ms: number) => (ms / 1_000).toFixed(3);
  const suites = results.map((result) => {
    const failures = result.steps.filter((step) => step.status === 'failed').length;
    const skipped = result.steps.filter((step) => step.status === 'skipped').length;
    const cases = result.steps.map((step, index) => {
      const open = `    <testcase classname="${xml(result.name)}" name="${xml(`${index + 1}. ${WORDS[step.kind]} ${step.title}`)}" time="${time(step.ms)}"`;
      if (step.status === 'failed')
        return `${open}>\n      <failure message="${xml(step.message ?? 'Failed')}"/>\n    </testcase>`;
      return step.status === 'skipped' ? `${open}><skipped/></testcase>` : `${open}/>`;
    });
    // Without this a scenario that never connected would look like it only has skipped steps.
    if (result.problem) {
      cases.unshift(
        `    <testcase classname="${xml(result.name)}" name="Connect" time="0">\n      <error message="${xml(result.problem)}"/>\n    </testcase>`,
      );
    }
    const counts = `tests="${cases.length}" failures="${failures}" errors="${result.problem ? 1 : 0}" skipped="${skipped}"`;
    return `  <testsuite name="${xml(result.name)}" file="${xml(result.file)}" ${counts} time="${time(result.ms)}">\n${cases.join('\n')}\n  </testsuite>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n${suites.join('\n')}\n</testsuites>\n`;
}
