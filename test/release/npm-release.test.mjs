import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';

import { release, parseOptions, npmCommand, stageSessionCommand, resumeRelease, waitForApproval } from '../../script/npm-release.mjs';

mkdirSync('test-results', { recursive: true });
const temporary = mkdtempSync(path.resolve('test-results/publishing-tests-'));
const id = '12345678-1234-1234-1234-123456789012';
const bytes = Buffer.from('preserved fixture tarball bytes');
const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
const shasum = createHash('sha1').update(bytes).digest('hex');

function fixture({ version = '2.11.0', tag = 'latest', configure = () => {} } = {}) {
    const directory = mkdtempSync(path.join(temporary, 'case-'));
    const pkg = { name: 'mathjslab', version, scripts: {}, publishConfig: { registry: 'https://registry.npmjs.org/', access: 'public' } };
    configure(pkg, directory);
    writeFileSync(path.join(directory, 'package.json'), JSON.stringify(pkg));
    const calls = [];
    const state = { metadata: { versions: ['2.10.0'], 'dist-tags': { latest: '2.10.0', beta: '1.7.0-b1' } }, stages: [] };
    const run = (args, options = {}) => {
        calls.push(args);
        if (args[0] === '--version') return state.npmVersion ?? '12.2.0';
        if (args.includes('--help')) return 'npm stage publish';
        if (args[0] === 'pack') {
            writeFileSync(path.join(args[args.indexOf('--pack-destination') + 1], `mathjslab-${version}.tgz`), bytes);
            return { mathjslab: { name: 'mathjslab', version, integrity, shasum, files: [{ path: 'LICENSE' }, { path: 'lib/core.js' }] } };
        }
        if (args[0] === 'view') {
            if (state.failure) throw Error(state.failure);
            return args[1].includes('@') ? state.published : state.metadata;
        }
        if (args[0] === 'whoami') return 'sergiolindau';
        if (args[0] === 'stage' && args[1] === 'list') return state.stages;
        if (args[0] === 'stage' && args[1] === 'publish') {
            if (state.uploadFailure) throw Error(state.uploadFailure);
            return [{ integrity, stageId: id }];
        }
        assert.fail('Unexpected npm operation: ' + JSON.stringify({ args, options }));
    };
    const invoke = (command, extra = {}) => release({ command, ...extra }, { directory, run, log: () => {} });
    invoke('pack', { tag });
    calls.length = 0;
    return {
        directory,
        pkg,
        calls,
        state,
        invoke,
        receipt: path.join(directory, 'test-results/npm-release', `mathjslab-${version}`, 'release.json'),
        artifact: path.join(directory, 'test-results/npm-release', `mathjslab-${version}`, `mathjslab-${version}.tgz`),
        pending: { id, packageName: 'mathjslab', version, tag, shasum, status: 'pending' },
    };
}

const uploads = (f) => f.calls.filter((args) => args[0] === 'stage' && args[1] === 'publish' && !args.includes('--help'));

test('pack preserves an immutable artifact and refuses overwrite', () => {
    const f = fixture();
    assert.equal(JSON.parse(readFileSync(f.receipt)).integrity, integrity);
    assert.throws(() => f.invoke('pack'), /already exists/);
    assert.equal(uploads(f).length, 0);
});

test('packing rejects missing entry points and inconsistent lockfile versions', () => {
    assert.throws(
        () =>
            fixture({
                configure: (pkg) => {
                    pkg.exports = { '.': './lib/missing.js' };
                },
            }),
        /entry point is missing/,
    );
    assert.throws(
        () =>
            fixture({
                configure: (_pkg, directory) => {
                    writeFileSync(path.join(directory, 'package-lock.json'), JSON.stringify({ version: '2.10.0', packages: { '': { version: '2.10.0' } } }));
                },
            }),
        /lockfile versions differ/,
    );
    assert.throws(() => fixture({ version: '2.11.0-beta.1' }), /Prereleases require/);
});

test('unsupported npm versions stop before registry operations', () => {
    const f = fixture();
    f.state.npmVersion = '11.14.0';
    assert.throws(() => f.invoke('stage'), /npm >=11.15.0/);
    assert.equal(
        f.calls.some((args) => args[0] === 'view'),
        false,
    );
});

test('submission uses the saved tarball, public access and immutable tag', () => {
    const f = fixture();
    assert.equal(f.invoke('stage'), 'pending');
    assert.deepEqual(uploads(f)[0], ['stage', 'publish', f.artifact, '--access=public', '--tag=latest', '--json']);
    assert.ok(existsSync(path.join(path.dirname(f.receipt), 'submission-attempted')));
    assert.equal(
        f.calls.some((args) => ['approve', 'reject', 'dist-tag', 'publish'].includes(args[0])),
        false,
    );
});

test('dry-run never leaves a submission marker and explicitly passes dry-run=true', () => {
    const f = fixture();
    assert.equal(f.invoke('stage', { dryRun: true }), 'dry-run');
    assert.ok(uploads(f)[0].includes('--dry-run=true'));
    assert.equal(existsSync(path.join(path.dirname(f.receipt), 'submission-attempted')), false);
});

test('npm configuration dry-run is honored by nested script aliases', () => {
    const previous = process.env.npm_config_dry_run;
    process.env.npm_config_dry_run = 'true';
    try {
        const options = parseOptions(['stage']);
        assert.equal(options.dryRun, true);
        const f = fixture();
        assert.equal(f.invoke('stage', options), 'dry-run');
        assert.equal(existsSync(path.join(path.dirname(f.receipt), 'submission-attempted')), false);
    } finally {
        if (previous === undefined) delete process.env.npm_config_dry_run;
        else process.env.npm_config_dry_run = previous;
    }
});

test('a pending stage resumes without another upload; completion remains blocked', () => {
    const f = fixture();
    f.state.stages = [f.pending];
    assert.equal(f.invoke('stage'), 'pending');
    assert.throws(() => f.invoke('complete'), /still pending/);
    assert.equal(uploads(f).length, 0);
});

test('publication requires matching version, integrity and tag and is repeatable', () => {
    const f = fixture();
    f.state.metadata.versions.push(f.pkg.version);
    f.state.metadata['dist-tags'].latest = f.pkg.version;
    f.state.published = { name: f.pkg.name, version: f.pkg.version, dist: { integrity } };
    assert.equal(f.invoke('complete'), 'published');
    assert.equal(f.invoke('stage'), 'published');
    assert.equal(uploads(f).length, 0);
    f.state.published.dist.integrity = 'sha512-other';
    assert.throws(() => f.invoke('complete'), /does not match/);
    f.state.published.dist.integrity = integrity;
    f.state.metadata['dist-tags'].latest = '2.12.0';
    assert.throws(() => f.invoke('complete'), /dist-tag differs/);
});

test('npm 12 array manifests are accepted and multiple manifests are rejected', () => {
    const f = fixture();
    const manifest = { name: f.pkg.name, version: f.pkg.version, dist: { integrity } };
    f.state.metadata.versions.push(f.pkg.version);
    f.state.metadata['dist-tags'].latest = f.pkg.version;
    f.state.metadata = [f.state.metadata];
    f.state.published = [manifest];
    assert.equal(f.invoke('complete'), 'published');
    f.state.metadata.push(f.state.metadata[0]);
    assert.throws(() => f.invoke('complete'), /exactly one registry manifest/);
});

test('ambiguous delivery or rejection requires deliberate retry of the same artifact', () => {
    const f = fixture();
    f.state.uploadFailure = 'network delivery unknown';
    assert.throws(() => f.invoke('stage'), /delivery unknown/);
    delete f.state.uploadFailure;
    assert.throws(() => f.invoke('stage'), /previous upload was attempted/);
    assert.throws(() => f.invoke('complete'), /rejected or removed/);
    assert.equal(uploads(f).length, 1);
    assert.equal(f.invoke('stage', { retry: true }), 'pending');
    assert.equal(uploads(f).length, 2);
    assert.equal(uploads(f)[0][2], uploads(f)[1][2]);
});

test('authentication, expiry, TLS and network errors never turn into missing versions', () => {
    for (const failure of ['E401', 'E403', 'expired token', 'TLS failure', 'network failure']) {
        const f = fixture();
        f.state.failure = failure;
        assert.throws(() => f.invoke('stage'), { message: failure });
        assert.equal(uploads(f).length, 0);
    }
});

test('mismatched pending artifacts, tags, IDs and terminal statuses block submission', () => {
    for (const change of [{ shasum: 'different' }, { tag: 'beta' }, { id: 'invalid' }, { status: 'rejected' }]) {
        const f = fixture();
        f.state.stages = [{ ...f.pending, ...change }];
        assert.throws(() => f.invoke('stage'), /differs|not pending/);
        assert.equal(uploads(f).length, 0);
    }
});

test('tarball tampering and local version changes stop before registry queries', () => {
    const f = fixture();
    writeFileSync(f.artifact, 'changed bytes');
    assert.throws(() => f.invoke('stage'), /integrity differs/);
    assert.equal(
        f.calls.some((args) => args[0] === 'view'),
        false,
    );
    const other = fixture();
    other.pkg.version = '2.12.0';
    writeFileSync(path.join(other.directory, 'package.json'), JSON.stringify(other.pkg));
    assert.throws(() => other.invoke('complete'), /No preserved release artifact/);
});

test('unknown metadata, duplicate stages and missing publication fail closed', () => {
    const f = fixture();
    f.state.metadata = {};
    assert.throws(() => f.invoke('stage'), /Unrecognized registry/);
    const duplicate = fixture();
    duplicate.state.stages = [duplicate.pending, duplicate.pending];
    assert.throws(() => duplicate.invoke('stage'), /Multiple stages/);
    const missing = fixture();
    assert.throws(() => missing.invoke('complete'), /not published/);
    assert.equal(uploads(missing).length, 0);
});

test('latest is never moved backwards; a deliberate alternate tag is preserved', () => {
    const f = fixture();
    f.state.metadata.versions.push('2.12.0');
    assert.throws(() => f.invoke('stage'), /latest backwards/);
    const beta = fixture({ version: '2.11.0-beta.1', tag: 'beta' });
    assert.equal(beta.invoke('stage'), 'pending');
    assert.ok(uploads(beta)[0].includes('--tag=beta'));
    assert.deepEqual(beta.state.metadata['dist-tags'], { latest: '2.10.0', beta: '1.7.0-b1' });
});

test('new lifecycle hooks require review, and invalid options cannot approve or publish directly', () => {
    const f = fixture();
    f.pkg.scripts.postpublish = 'unexpected operation';
    writeFileSync(path.join(f.directory, 'package.json'), JSON.stringify(f.pkg));
    assert.throws(() => f.invoke('stage'), /lifecycle postpublish/);
    for (const args of [['approve'], ['stage', '--otp', 'secret'], ['stage', '--tag', 'beta'], ['pack', '--tag'], ['complete', '--retry'], ['stage', '--dry-run', '--retry']]) {
        assert.throws(() => parseOptions(args));
    }
    assert.deepEqual(parseOptions(['stage', '--dry-run']), { command: 'stage', dryRun: true, retry: false });
});

test('npm transport suppresses secret-bearing output and accepts only explicit E404 as absent', () => {
    const previous = process.env.npm_execpath;
    const fake = path.join(temporary, 'npm-error.cjs');
    writeFileSync(fake, 'console.log(JSON.stringify({error:{code:process.argv[2],summary:"secret-token-must-not-leak"}})); process.exit(1);');
    process.env.npm_execpath = fake;
    try {
        assert.equal(npmCommand(['E404'], { allowMissing: true }), null);
        assert.throws(
            () => npmCommand(['E401'], { allowMissing: true }),
            (error) => error.message.includes('E401') && !error.message.includes('secret-token'),
        );
        assert.throws(() => npmCommand(['E404']), /E404/);
    } finally {
        if (previous === undefined) delete process.env.npm_execpath;
        else process.env.npm_execpath = previous;
    }
});

test('main release command has no implicit Git writes or direct publication', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
    assert.equal(pkg.scripts['do:all'], 'npm run release:prepare && npm run release:resume');
    assert.equal(pkg.scripts['npm:publish'], 'npm run release:stage');
    assert.doesNotMatch(pkg.scripts['release:prepare'], /git:|npm:publish|release:stage/);
    assert.equal(pkg.scripts['release:complete'], 'node script/npm-release.mjs complete');
    assert.equal(pkg.scripts['release:resume'], 'node script/npm-release.mjs resume');
});

test('Windows credential adapter is automatic, bounded and not required on other platforms', () => {
    const stage = stageSessionCommand({ command: 'stage', dryRun: true }, 'win32', {});
    assert.equal(stage.executable, 'pwsh');
    assert.ok(stage.args.includes('-DryRun'));
    assert.ok(stage.args.includes('stage'));
    assert.ok(stage.args.some((arg) => arg.endsWith('npm-stage-run.ps1')));
    assert.equal(stageSessionCommand({ command: 'pack' }, 'win32', {}), null);
    assert.equal(stageSessionCommand({ command: 'stage' }, 'linux', {}), null);
    assert.equal(stageSessionCommand({ command: 'stage' }, 'darwin', {}), null);
    assert.equal(stageSessionCommand({ command: 'resume' }, 'win32', { MATHJSLAB_NPM_STAGE_SESSION: '1' }), null);
    assert.ok(stageSessionCommand({ command: 'resume', retry: true }, 'win32', {}).args.includes('-Retry'));
});

test('resume stages, waits for human approval and then verifies public availability', async () => {
    const order = [];
    const state = await resumeRelease(
        { command: 'resume' },
        {
            interactive: true,
            run: (options) => {
                order.push(options.command);
                return options.command === 'stage' ? 'pending' : 'published';
            },
            wait: async () => {
                order.push('human approval');
            },
        },
    );
    assert.equal(state, 'published');
    assert.deepEqual(order, ['stage', 'human approval', 'complete']);
});

test('resume never stages noninteractively and dry-run never waits for approval', async () => {
    let commands = 0;
    await assert.rejects(
        resumeRelease(
            { command: 'resume' },
            {
                interactive: false,
                run: () => {
                    commands++;
                },
            },
        ),
        /interactive terminal/,
    );
    assert.equal(commands, 0);
    assert.equal(
        await resumeRelease(
            { command: 'resume', dryRun: true },
            {
                interactive: false,
                run: (options) => {
                    assert.equal(options.command, 'stage');
                    assert.equal(options.dryRun, true);
                    return 'dry-run';
                },
                wait: async () => {
                    assert.fail('Dry-run must not request approval');
                },
            },
        ),
        'dry-run',
    );
});

test('resume confirms an already published artifact without another approval prompt', async () => {
    assert.equal(
        await resumeRelease(
            { command: 'resume' },
            {
                interactive: true,
                run: () => 'published',
                wait: async () => {
                    assert.fail('Published artifact must not require another approval');
                },
            },
        ),
        'published',
    );
});

test('interrupted approval and a version still pending cannot complete the release', async () => {
    const interrupted = [];
    await assert.rejects(
        resumeRelease(
            { command: 'resume' },
            {
                interactive: true,
                run: (options) => {
                    interrupted.push(options.command);
                    return 'pending';
                },
                wait: async () => {
                    throw Error('User interrupted approval wait');
                },
            },
        ),
        /interrupted approval/,
    );
    assert.deepEqual(interrupted, ['stage']);
    await assert.rejects(
        resumeRelease(
            { command: 'resume' },
            {
                interactive: true,
                run: (options) => {
                    if (options.command === 'complete') throw Error('Release is still pending approval');
                    return 'pending';
                },
                wait: async () => {},
            },
        ),
        /still pending/,
    );
});

test('approval wait accepts ENTER and rejects terminal EOF', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const approval = waitForApproval(input, output);
    input.end('\n');
    await approval;
    const closedInput = new PassThrough();
    const interrupted = waitForApproval(closedInput, new PassThrough());
    closedInput.end();
    await assert.rejects(interrupted, /interrupted/);
});

test('CLI resume refuses a noninteractive terminal before any npm operation', () => {
    const marker = path.join(temporary, 'unexpected-npm-call');
    const fakeNpm = path.join(temporary, 'no-network.cjs');
    writeFileSync(fakeNpm, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'called'); process.exit(1);`);
    const result = spawnSync(process.execPath, ['script/npm-release.mjs', 'resume'], {
        cwd: new URL('../../', import.meta.url),
        env: { ...process.env, npm_execpath: fakeNpm, MATHJSLAB_NPM_STAGE_SESSION: '1', npm_config_dry_run: 'false', NPM_CONFIG_DRY_RUN: 'false' },
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /interactive terminal/);
    assert.equal(existsSync(marker), false);
});

test('repeated release flags are rejected before running npm', () => {
    for (const args of [
        ['stage', '--dry-run', '--dry-run'],
        ['stage', '--retry', '--retry'],
        ['pack', '--tag', 'beta', '--tag', 'next'],
    ]) {
        assert.throws(() => parseOptions(args), /repeated release option/);
    }
});
