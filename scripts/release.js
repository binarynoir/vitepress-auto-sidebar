#!/usr/bin/env node
// Bumps the version, tags, and pushes. Pushing the tag triggers
// .github/workflows/release.yml, which tests, builds, publishes to npm,
// and creates the GitHub release — this script only handles the local half.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const bumpType = process.argv[2];
const semverBumps = ['patch', 'minor', 'major'];
const validTypes = [...semverBumps, 'prepatch', 'preminor', 'premajor', 'prerelease'];

// A bump type or an exact version, nothing else.
const exactVersion = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

if (!validTypes.includes(bumpType) && !exactVersion.test(bumpType ?? '')) {
  console.error(`Usage: npm run release -- <${validTypes.join('|')}|<version>>`);
  console.error('   or: npm run release:patch / release:minor / release:major');
  process.exit(1);
}

// No shell: arguments go straight to the program, so nothing in them can run as a command.
function run(cmd, ...args) {
  console.log(`$ ${[cmd, ...args].join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit' });
}

function runCapture(cmd, ...args) {
  return execFileSync(cmd, args, { encoding: 'utf-8' }).trim();
}

/** For a plain `patch`/`minor`/`major` bump, compute the resulting version without side effects. */
function computeNextVersion(currentVersion, type) {
  const match = currentVersion.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match || !semverBumps.includes(type)) return null;
  const [major, minor, patch] = match.slice(1).map(Number);
  if (type === 'major') return `${major + 1}.0.0`;
  if (type === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

const branch = runCapture('git', 'rev-parse', '--abbrev-ref', 'HEAD');
if (branch !== 'main') {
  console.error(`Refusing to release from branch "${branch}" — switch to main first.`);
  process.exit(1);
}

if (runCapture('git', 'status', '--porcelain')) {
  console.error('Working tree is not clean — commit or stash your changes first.');
  process.exit(1);
}

run('git', 'fetch', 'origin', 'main');
const local = runCapture('git', 'rev-parse', 'HEAD');
const remote = runCapture('git', 'rev-parse', 'origin/main');
if (local !== remote) {
  console.error('Local main is not in sync with origin/main — pull or push first.');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'));
const nextVersion = computeNextVersion(pkg.version, bumpType);

const changelogUrl = new URL('../CHANGELOG.md', import.meta.url);
const changelog = readFileSync(changelogUrl, 'utf-8');
const unreleasedMatch = changelog.match(/## \[Unreleased\]\n([\s\S]*?)(?=\n## \[|$)/);
const unreleasedBody = unreleasedMatch?.[1]?.trim() ?? '';
const versionHeadingMatch = nextVersion
  ? changelog.match(new RegExp(`## \\[${nextVersion.replace(/\./g, '\\.')}\\][^\\n]*\\n([\\s\\S]*?)(?=\\n## \\[|$)`))
  : null;
const versionAlreadyDocumented = !!versionHeadingMatch?.[1]?.trim();

if (unreleasedBody) {
  if (nextVersion) {
    // Promote [Unreleased] -> [nextVersion] - date, and leave a fresh empty [Unreleased] above it.
    const date = new Date().toISOString().slice(0, 10);
    const updated = changelog.replace(
      /## \[Unreleased\]\n[\s\S]*?(?=\n## \[|$)/,
      `## [Unreleased]\n\n## [${nextVersion}] - ${date}\n\n${unreleasedBody}\n`,
    );
    writeFileSync(changelogUrl, updated);
    run('git', 'add', 'CHANGELOG.md');
    run('git', 'commit', '-m', `docs: changelog for v${nextVersion}`);
  }
  // else: a prerelease/explicit-version bump — leave CHANGELOG.md as written under [Unreleased].
} else if (!versionAlreadyDocumented) {
  console.error(
    nextVersion
      ? `CHANGELOG.md has no entries under [Unreleased] and no [${nextVersion}] section — add release notes first.`
      : 'CHANGELOG.md has no entries under [Unreleased] — add release notes first.',
  );
  process.exit(1);
}

run('npm', 'run', 'typecheck');
run('npm', 'run', 'lint');
run('npm', 'run', 'format:check');
run('npm', 'test');
run('npm', 'run', 'build');

run('npm', 'version', bumpType);
run('git', 'push', '--follow-tags');

console.log('\nPushed — the release workflow will now test, build, publish to npm, and create the GitHub release.');
