import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const registry = 'https://registry.npmjs.org/';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const digest = (bytes) => 'sha512-' + createHash('sha512').update(bytes).digest('base64');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Keep npm output private: errors and logs may contain account or registry data.
export function npmCommand(args, { cwd = root, json = true, allowMissing = false } = {}) {
    if (!process.env.npm_execpath) throw Error('Run through npm run release:pack, release:stage or release:complete.');
    const result = spawnSync(
        process.execPath,
        [
            process.env.npm_execpath,
            ...args,
            '--registry',
            registry,
            '--ignore-scripts',
            '--fetch-retries=0',
            '--fetch-timeout=15000',
            '--logs-max=0',
            '--loglevel=silent',
            ...(json ? ['--json'] : []),
        ],
        { cwd, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 16 * 1024 * 1024 },
    );
    let output;
    try {
        output = JSON.parse(result.stdout);
    } catch {
        // Commands such as whoami and --version return text instead of JSON.
    }
    if (result.error || result.status !== 0) {
        const code = output?.error?.code;
        if (allowMissing && !result.error && code === 'E404') return null;
        const safeCode = typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? code : 'NPM_FAILED';
        throw Error(`npm ${args[0]} failed (${safeCode}). Check authentication, token expiry, permissions, TLS and network. If submission was attempted, inspect npm before retrying.`);
    }
    if (!json) return result.stdout.trim();
    if (output === undefined) throw Error(`npm ${args[0]} returned invalid JSON; stopping.`);
    return output;
}

export function parseOptions(args) {
    const [command, ...rest] = args;
    if (!['pack', 'stage', 'complete', 'resume'].includes(command))
        throw Error('Usage: npm run release:pack [-- --tag <tag>] | release:stage [-- --dry-run|--retry] | release:complete | release:resume [-- --dry-run|--retry]');
    const options = {
        command,
        dryRun: ['stage', 'resume'].includes(command) && [process.env.npm_config_dry_run, process.env.NPM_CONFIG_DRY_RUN].some((value) => value === 'true' || value === '1'),
        retry: false,
    };
    const seen = new Set();
    for (let i = 0; i < rest.length; i++) {
        if (seen.has(rest[i])) throw Error('Unsupported or repeated release option.');
        seen.add(rest[i]);
        if (rest[i] === '--tag' && command === 'pack' && !options.tag) options.tag = rest[++i];
        else if (rest[i] === '--dry-run' && ['stage', 'resume'].includes(command)) options.dryRun = true;
        else if (rest[i] === '--retry' && ['stage', 'resume'].includes(command)) options.retry = true;
        else throw Error('Unsupported or repeated release option.');
    }
    if (rest.includes('--tag') && !options.tag) throw Error('--tag requires a value.');
    if (options.dryRun && options.retry) throw Error('--dry-run and --retry cannot be combined.');
    return options;
}

function singlePack(output) {
    const items = Array.isArray(output) ? output : Object.values(output);
    if (items.length !== 1 || !items[0]?.integrity) throw Error('Expected exactly one npm package with integrity.');
    return items[0];
}

// npm 12 emits an array for npm view; older supported CLIs emit an object.
function singleManifest(output) {
    if (output === null) return null;
    if (Array.isArray(output)) {
        if (output.length !== 1) throw Error('Expected exactly one registry manifest.');
        return output[0];
    }
    return output;
}

export function validatePackage(pkg) {
    if (pkg.name !== 'mathjslab' || pkg.private) throw Error('This release workflow only supports the public mathjslab package.');
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(pkg.version)) throw Error('Invalid package version.');
    if (pkg.publishConfig?.registry !== registry || pkg.publishConfig?.access !== 'public') throw Error('Expected the public npm registry and public publishConfig.');
    for (const key of ['prepublishOnly', 'prepare', 'prepack', 'postpack', 'publish', 'postpublish']) {
        if (pkg.scripts?.[key]) throw Error(`Release lifecycle ${key} requires review: this workflow publishes a prebuilt tarball with scripts disabled.`);
    }
}

export function validateReceipt(receipt, pkg, bytes) {
    if (receipt.schemaVersion !== 1 || receipt.name !== pkg.name || receipt.version !== pkg.version || receipt.registry !== registry)
        throw Error('Release receipt does not match the local package and registry.');
    if (!/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(receipt.tag)) throw Error('Invalid dist-tag in release receipt.');
    if (receipt.filename !== `${pkg.name}-${pkg.version}.tgz`) throw Error('Invalid tarball filename in release receipt.');
    if (digest(bytes) !== receipt.integrity) throw Error('Release tarball integrity differs from the preserved receipt.');
    if (createHash('sha1').update(bytes).digest('hex') !== receipt.shasum) throw Error('Release tarball shasum differs from the preserved receipt.');
}

export function verifyPublished(manifest, tags, receipt) {
    if (manifest.name !== receipt.name || manifest.version !== receipt.version || manifest.dist?.integrity !== receipt.integrity)
        throw Error('Published package does not match the preserved release artifact.');
    if (tags?.[receipt.tag] !== receipt.version) throw Error('Version is published, but the intended dist-tag differs. Review it manually; no tag was moved.');
}

export function findStage(items, receipt) {
    if (!Array.isArray(items)) throw Error('Unrecognized npm stage list response.');
    const matches = items.filter((item) => item.packageName === receipt.name && item.version === receipt.version);
    if (matches.length > 1) throw Error('Multiple stages match this version; review them manually.');
    const stage = matches[0];
    if (stage && (!uuid.test(stage.id) || stage.tag !== receipt.tag || stage.shasum !== receipt.shasum))
        throw Error('Existing stage differs from the preserved artifact or dist-tag; review it manually.');
    if (stage && stage.status && !['pending', 'staged'].includes(stage.status)) throw Error('Existing stage is not pending; inspect its status on npmjs.com.');
    return stage;
}

function checkTools(run) {
    const node = process.versions.node.split('.').map(Number);
    if (node[0] < 22 || (node[0] === 22 && node[1] < 14)) throw Error('Staged publishing requires Node.js >=22.14.0 and a Node version supported by your npm CLI.');
    const npm = run(['--version'], { json: false }).split('.').map(Number);
    if (npm[0] < 11 || (npm[0] === 11 && npm[1] < 15) || !Number.isInteger(npm[0])) throw Error('Staged publishing requires npm >=11.15.0.');
    run(['stage', 'publish', '--help'], { json: false });
}

function checkLatest(manifest, receipt) {
    if (receipt.tag !== 'latest') return;
    if (receipt.version.includes('-')) throw Error('Use a separate explicit dist-tag for a prerelease.');
    const stable = Object.keys(manifest?.versions ?? {}).filter((version) => /^\d+\.\d+\.\d+$/.test(version));
    const candidate = receipt.version.split('+')[0].split('.').map(BigInt);
    for (const version of stable) {
        const parts = version.split('.').map(BigInt);
        const index = parts.findIndex((part, i) => part !== candidate[i]);
        if (index === -1 || parts[index] > candidate[index]) throw Error('Refusing to move latest backwards. Pack with a different explicit dist-tag.');
    }
}

function verifyPackedTargets(pkg, files) {
    const packed = new Set(files.map((file) => file.path));
    const visit = (value) => {
        if (typeof value === 'string') {
            if (!packed.has(value.replace(/^\.\//, ''))) throw Error('A declared package entry point is missing from the tarball. Rebuild and validate before packing.');
        } else if (value && typeof value === 'object') {
            for (const target of Object.values(value)) visit(target);
        }
    };
    visit(pkg.exports);
    for (const key of ['main', 'module', 'types']) visit(pkg[key]);
}

// The tarball and receipt are the only local release state. npm remains the
// authority for publication and pending stages; there is no approval polling.
export function release(options, { directory = root, run = npmCommand, log = console.log } = {}) {
    if (!['pack', 'stage', 'complete'].includes(options.command)) throw Error('Use resumeRelease for the interactive resume workflow.');
    options = { dryRun: false, retry: false, ...options };
    const pkg = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));
    validatePackage(pkg);
    checkTools(run);
    const location = path.join(directory, 'test-results', 'npm-release', `${pkg.name}-${pkg.version}`);
    const receiptPath = path.join(location, 'release.json');
    const attemptPath = path.join(location, 'submission-attempted');
    if (options.command === 'pack') {
        if (existsSync(location)) throw Error('Release directory already exists. Preserve it for resume, or archive it manually before preparing a replacement.');
        const lockPath = path.join(directory, 'package-lock.json');
        if (existsSync(lockPath)) {
            const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
            if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) throw Error('Package and lockfile versions differ.');
        }
        const tag = options.tag ?? pkg.publishConfig.tag ?? 'latest';
        if (!/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(tag)) throw Error('Invalid dist-tag.');
        if (tag === 'latest' && pkg.version.includes('-')) throw Error('Prereleases require a separate explicit --tag.');
        mkdirSync(location, { recursive: true });
        const packed = singlePack(run(['pack', '--json', '--pack-destination', location], { cwd: directory }));
        const receipt = {
            schemaVersion: 1,
            name: pkg.name,
            version: pkg.version,
            registry,
            tag,
            filename: `${pkg.name}-${pkg.version}.tgz`,
            integrity: packed.integrity,
            shasum: packed.shasum,
        };
        const bytes = readFileSync(path.join(location, receipt.filename));
        validateReceipt(receipt, pkg, bytes);
        if (packed.name !== pkg.name || packed.version !== pkg.version || !packed.files?.some((file) => file.path === 'LICENSE')) throw Error('Packed manifest or license is invalid.');
        if (!packed.files.some((file) => file.path.startsWith('lib/')) || packed.files.some((file) => /^(src|test|test-results|node_modules)\//.test(file.path)))
            throw Error('Missing build artifacts or development files leaked into tarball.');
        verifyPackedTargets(pkg, packed.files);
        writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
        log(`Preserved ${pkg.name}@${pkg.version} (${tag}): ${path.join(location, receipt.filename)}. No registry write.`);
        return 'packed';
    }
    if (!existsSync(receiptPath)) throw Error('No preserved release artifact. Run release:prepare or release:pack first.');
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
    // Validate the filename before resolving it under the release directory.
    if (receipt.filename !== `${pkg.name}-${pkg.version}.tgz`) throw Error('Invalid tarball filename in release receipt.');
    const artifact = path.join(location, receipt.filename);
    validateReceipt(receipt, pkg, readFileSync(artifact));
    const metadata = singleManifest(run(['view', pkg.name, '--json', '--prefer-online'], { allowMissing: true }));
    if (
        metadata &&
        (!Array.isArray(metadata.versions) || !metadata.versions.every((version) => typeof version === 'string') || !metadata['dist-tags'] || typeof metadata['dist-tags'] !== 'object')
    )
        throw Error('Unrecognized registry metadata; stopping.');
    if (metadata?.versions.includes(pkg.version)) {
        const published = singleManifest(run(['view', `${pkg.name}@${pkg.version}`, '--json', '--prefer-online']));
        verifyPublished(published, metadata['dist-tags'], receipt);
        log(`Confirmed published: ${pkg.name}@${pkg.version}, tag ${receipt.tag}, exact preserved integrity. No upload performed.`);
        return 'published';
    }
    const stages = run(['stage', 'list', pkg.name, '--json']);
    const stage = findStage(stages, receipt);
    if (stage) {
        log(`Awaiting human review and 2FA approval on npmjs.com: ${pkg.name}@${pkg.version}, tag ${receipt.tag}, stage ${stage.id}. Run npm run release:complete afterwards.`);
        if (options.command === 'complete') throw Error('Release is still pending approval; completion stopped.');
        return 'pending';
    }
    if (options.command === 'complete') throw Error('Version is not published and no matching pending stage exists. It may have been rejected or removed; inspect npmjs.com.');
    checkLatest(metadata ? { versions: Object.fromEntries(metadata.versions.map((version) => [version, true])) } : null, receipt);
    run(['whoami'], { json: false });
    if (existsSync(attemptPath) && !options.retry && !options.dryRun)
        throw Error(
            'A previous upload was attempted, but no matching stage or published version was found. Inspect npmjs.com; use --retry only after resolving rejection or uncertain delivery.',
        );
    if (!options.dryRun && !existsSync(attemptPath)) writeFileSync(attemptPath, new Date().toISOString() + '\n', { flag: 'wx' });
    const output = run(['stage', 'publish', artifact, '--access=public', `--tag=${receipt.tag}`, ...(options.dryRun ? ['--dry-run=true'] : []), '--json']);
    if (options.dryRun) {
        log('Staging dry-run passed. No upload or approval was performed. Authentication and stage-only permissions still require live validation.');
        return 'dry-run';
    }
    const packed = singlePack(output);
    if (!uuid.test(packed.stageId) || packed.integrity !== receipt.integrity)
        throw Error('Unexpected staging response. Inspect npm stage list before retrying; submission may have succeeded.');
    log(`Awaiting human review and 2FA approval on npmjs.com: ${pkg.name}@${pkg.version}, tag ${receipt.tag}, stage ${packed.stageId}. Run npm run release:complete afterwards.`);
    return 'pending';
}

// Windows DPAPI requires PowerShell. Keep that adapter out of package.json and
// let other platforms use their established npm authentication configuration.
export function stageSessionCommand(options, platform = process.platform, environment = process.env) {
    if (platform !== 'win32' || options.command === 'pack' || environment.MATHJSLAB_NPM_STAGE_SESSION === '1') return null;
    return {
        executable: 'pwsh',
        args: [
            '-NoProfile',
            '-File',
            path.join(root, 'script', 'npm-stage-run.ps1'),
            '-NodePath',
            process.execPath,
            '-Command',
            options.command,
            ...(options.dryRun ? ['-DryRun'] : []),
            ...(options.retry ? ['-Retry'] : []),
        ],
    };
}

export function waitForApproval(input = process.stdin, output = process.stdout) {
    const terminal = createInterface({ input, output });
    return new Promise((resolve, reject) => {
        let answered = false;
        terminal.once('line', () => {
            answered = true;
            terminal.close();
            resolve();
        });
        terminal.once('SIGINT', () => terminal.close());
        terminal.once('close', () => {
            if (!answered) reject(Error('Approval wait interrupted. The preserved artifact can be resumed with npm run release:resume.'));
        });
        terminal.setPrompt('Review and approve on npmjs.com with 2FA (DESKTOP-01), then press ENTER here to verify. Ctrl+C stops safely.\n');
        terminal.prompt();
    });
}

export async function resumeRelease(options, { run = release, wait = waitForApproval, interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY) } = {}) {
    if (!options.dryRun && !interactive) throw Error('release:resume requires an interactive terminal before staging. Use release:stage and release:complete separately for automation.');
    const state = run({ ...options, command: 'stage' });
    if (options.dryRun || state === 'published') return state;
    if (state !== 'pending') throw Error('Unexpected staging state; completion stopped.');
    await wait();
    // Pressing ENTER only requests a registry read. It never approves a stage.
    const completed = run({ command: 'complete' });
    if (completed !== 'published') throw Error('Publication was not confirmed; release completion stopped.');
    return completed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const options = parseOptions(process.argv.slice(2));
        if (options.command === 'resume' && !options.dryRun && !(process.stdin.isTTY && process.stdout.isTTY))
            throw Error('release:resume requires an interactive terminal before staging. Use release:stage and release:complete separately for automation.');
        const session = stageSessionCommand(options);
        if (session) {
            const child = spawnSync(session.executable, session.args, { cwd: root, stdio: 'inherit', windowsHide: true });
            if (child.error || child.status === null) throw Error('Could not run the Windows stage-token adapter. PowerShell 7 and the saved stage token are required.');
            process.exitCode = child.status;
        } else if (options.command === 'resume') {
            await resumeRelease(options);
        } else {
            release(options);
        }
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
