// Fork (atlas phase 2): `archify atlas validate|build` argument handling.
// Loaded lazily from bin/archify.mjs (like `archify pr`), so installations
// that copy only the core CLI modules keep working.

import fs from 'node:fs';
import { affectedAtlas, buildAtlas, pinAtlas, validateAtlas } from './build.mjs';
import { formatAtlasReport, formatPinReport } from './report.mjs';
import { formatAffected } from './affected.mjs';
import { parseRepoOverrides } from './repositories.mjs';
import { diffAtlas, formatDiffReport } from './diff.mjs';

const SUBCOMMANDS = ['validate', 'build', 'pin', 'affected', 'diff'];
// Fork (atlas phase 3): options that may be given several times.
const REPEATABLE = ['--repo', '--only', '--since'];
const QUALITIES = ['standard', 'showcase'];

function parseOptions(args, { flags, values, lists = [] }, subcommand, rejectCliArgument) {
  const options = { flags: {}, values: {}, positional: [], lists: {} };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith('--')) {
      options.positional.push(arg);
      continue;
    }
    // `--files a b c`: every following argument up to the next option.
    if (lists.includes(arg)) {
      options.lists[arg] ||= [];
      while (index + 1 < args.length && !args[index + 1].startsWith('--')) options.lists[arg].push(args[++index]);
      continue;
    }
    const [name, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    if (flags.includes(name) && inline === undefined) {
      options.flags[name] = true;
      continue;
    }
    if (values.includes(name)) {
      const value = inline !== undefined ? inline : args[index + 1];
      if (value === undefined || value === '' || (inline === undefined && value.startsWith('--'))) {
        rejectCliArgument(`${name} requires a value.`, { code: 'cli/missing-option-value', subject: { command: `atlas ${subcommand}`, option: name }, supportedFixes: [`pass a value after ${name}`] });
      }
      if (REPEATABLE.includes(name)) (options.lists[name] ||= []).push(value);
      else options.values[name] = value;
      if (inline === undefined) index += 1;
      continue;
    }
    rejectCliArgument(`Unknown atlas ${subcommand} option "${arg}".`, { code: 'cli/unsupported-option', subject: { command: `atlas ${subcommand}`, option: arg }, supportedFixes: ['remove the unknown option and retry'] });
  }
  return options;
}

export async function commandAtlas(args, { rejectCliArgument, usage }) {
  const [subcommand, ...rest] = args;
  if (!SUBCOMMANDS.includes(subcommand)) {
    rejectCliArgument(`archify atlas expects one of: ${SUBCOMMANDS.join(', ')}.\n\n${usage()}`, {
      code: 'cli/invalid-arguments', subject: { command: 'atlas', subcommand: subcommand ?? null },
      supportedFixes: SUBCOMMANDS.map((name) => `use: archify atlas ${name} <manifest.atlas.json> ...`),
    });
  }
  const specs = {
    build: { flags: ['--json', '--strict', '--no-finalize'], values: ['--out-dir', '--repo-root', '--quality', '--repo'] },
    validate: { flags: ['--json', '--strict'], values: ['--repo-root', '--quality', '--out-dir', '--repo'] },
    pin: { flags: ['--json', '--fix-drift', '--dry-run'], values: ['--repo', '--only'] },
    affected: { flags: ['--json'], values: ['--repo', '--since', '--files-from'], lists: ['--files'] },
    // Fork (atlas diff)
    diff: { flags: ['--json', '--strict', '--no-finalize'], values: ['--base', '--out-dir', '--repo', '--repo-root', '--quality'] },
  };
  const options = parseOptions(rest, specs[subcommand], subcommand, rejectCliArgument);
  if (options.positional.length !== 1) {
    rejectCliArgument(`atlas ${subcommand} expects exactly one <manifest.atlas.json>.\n\n${usage()}`, { code: 'cli/invalid-arguments', subject: { command: `atlas ${subcommand}` } });
  }
  const quality = options.values['--quality'];
  if (quality !== undefined && !QUALITIES.includes(quality)) {
    rejectCliArgument(`--quality must be one of ${QUALITIES.join(', ')}.`, { code: 'cli/invalid-option-value', subject: { command: `atlas ${subcommand}`, option: '--quality' }, evidence: { value: quality } });
  }
  const { overrides, problems } = parseRepoOverrides(options.lists['--repo'] || []);
  if (problems.length) {
    rejectCliArgument(`--repo expects <id>=<path> (got ${problems.map((value) => JSON.stringify(value)).join(', ')}).`, { code: 'cli/invalid-option-value', subject: { command: `atlas ${subcommand}`, option: '--repo' }, supportedFixes: ['pass --repo nest-web=/abs/path/to/nest-web'] });
  }
  const common = {
    strict: Boolean(options.flags['--strict']),
    repoRoot: options.values['--repo-root'],
    quality,
    outDir: options.values['--out-dir'],
    repos: overrides,
  };
  if (subcommand === 'diff') {
    const base = options.values['--base'];
    if (!base) {
      rejectCliArgument('atlas diff needs --base <git-rev> (a commit, branch or tag in the repository holding the manifest).', { code: 'cli/invalid-arguments', subject: { command: 'atlas diff', option: '--base' }, supportedFixes: ['pass --base origin/main, --base HEAD~1 or a commit sha'] });
    }
    const summary = diffAtlas(options.positional[0], { ...common, base, finalize: !options.flags['--no-finalize'] });
    if (options.flags['--json']) console.log(JSON.stringify(summary, null, 2));
    else (summary.ok ? console.log : console.error)(formatDiffReport(summary));
    process.exitCode = summary.ok ? 0 : 1;
    return;
  }
  let report;
  if (subcommand === 'build') report = buildAtlas(options.positional[0], { ...common, finalize: !options.flags['--no-finalize'] });
  else if (subcommand === 'validate') report = validateAtlas(options.positional[0], common);
  else if (subcommand === 'pin') {
    report = pinAtlas(options.positional[0], { ...common, fixDrift: Boolean(options.flags['--fix-drift']), dryRun: Boolean(options.flags['--dry-run']), only: options.lists['--only'] || [] });
  } else {
    const files = [...(options.lists['--files'] || [])];
    const from = options.values['--files-from'];
    if (from !== undefined) {
      let text = '';
      try {
        text = fs.readFileSync(from === '-' ? 0 : from, 'utf8');
      } catch (error) {
        rejectCliArgument(`--files-from could not be read: ${error.message}`, { code: 'cli/invalid-option-value', subject: { command: 'atlas affected', option: '--files-from' } });
      }
      files.push(...text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    }
    const since = options.lists['--since'] || [];
    if (!files.length && !since.length) {
      rejectCliArgument('atlas affected needs --files <path...>, --files-from <file|->, or --since <rev>.', { code: 'cli/invalid-arguments', subject: { command: 'atlas affected' } });
    }
    report = affectedAtlas(options.positional[0], { ...common, files, since });
  }
  if (options.flags['--json']) console.log(JSON.stringify(report, null, 2));
  else {
    const format = subcommand === 'pin' ? formatPinReport : subcommand === 'affected' && report.matches ? formatAffected : formatAtlasReport;
    (report.ok ? console.log : console.error)(format(report));
  }
  process.exitCode = report.ok ? 0 : 1;
}
