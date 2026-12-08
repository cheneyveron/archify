// Fork (atlas phase 2): `archify atlas validate|build` argument handling.
// Loaded lazily from bin/archify.mjs (like `archify pr`), so installations
// that copy only the core CLI modules keep working.

import { buildAtlas, validateAtlas } from './build.mjs';
import { formatAtlasReport } from './report.mjs';

const SUBCOMMANDS = ['validate', 'build'];
const QUALITIES = ['standard', 'showcase'];

function parseOptions(args, { flags, values }, subcommand, rejectCliArgument) {
  const options = { flags: {}, values: {}, positional: [] };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith('--')) {
      options.positional.push(arg);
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
      options.values[name] = value;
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
  const spec = subcommand === 'build'
    ? { flags: ['--json', '--strict', '--no-finalize'], values: ['--out-dir', '--repo-root', '--quality'] }
    : { flags: ['--json', '--strict'], values: ['--repo-root', '--quality', '--out-dir'] };
  const options = parseOptions(rest, spec, subcommand, rejectCliArgument);
  if (options.positional.length !== 1) {
    rejectCliArgument(`atlas ${subcommand} expects exactly one <manifest.atlas.json>.\n\n${usage()}`, { code: 'cli/invalid-arguments', subject: { command: `atlas ${subcommand}` } });
  }
  const quality = options.values['--quality'];
  if (quality !== undefined && !QUALITIES.includes(quality)) {
    rejectCliArgument(`--quality must be one of ${QUALITIES.join(', ')}.`, { code: 'cli/invalid-option-value', subject: { command: `atlas ${subcommand}`, option: '--quality' }, evidence: { value: quality } });
  }
  const common = {
    strict: Boolean(options.flags['--strict']),
    repoRoot: options.values['--repo-root'],
    quality,
    outDir: options.values['--out-dir'],
  };
  const report = subcommand === 'build'
    ? buildAtlas(options.positional[0], { ...common, finalize: !options.flags['--no-finalize'] })
    : validateAtlas(options.positional[0], common);
  if (options.flags['--json']) console.log(JSON.stringify(report, null, 2));
  else (report.ok ? console.log : console.error)(formatAtlasReport(report));
  process.exitCode = report.ok ? 0 : 1;
}
