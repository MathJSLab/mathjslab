import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { build } from 'esbuild';
import { summarize } from '../../../script/benchmark/statistics.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const script = fileURLToPath(import.meta.url);
const kinds = ['rows', 'columns', 'linear'];
const emit = (value) => process.stdout.write(JSON.stringify(value) + '\n');
const memoryCases = [
    { id: 'shared.row-vector', dimensions: [1, 131072], payload: 'shared' },
    { id: 'shared.column-vector', dimensions: [131072, 1], payload: 'shared' },
    { id: 'shared.matrix', dimensions: [256, 512], payload: 'shared' },
    { id: 'shared.nd', dimensions: [16, 32, 16, 16], payload: 'shared' },
    { id: 'number.matrix', dimensions: [256, 512], payload: 'number' },
    { id: 'decimal.matrix', dimensions: [256, 512], payload: 'decimal' },
];

function optionsOf(args) {
    const result = { environment: 'node', rounds: 3, samples: 9, warmups: 3, targetMs: 10, memory: true, raw: false };
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--raw') result.raw = true;
        else if (args[i] === '--no-memory') result.memory = false;
        else if (args[i] === '--help') return { help: true };
        else {
            const flag = args[i],
                value = args[++i];
            if (!value) throw Error(`Missing ${flag} value.`);
            if (flag === '--environment') result.environment = value;
            else if (flag === '--filter') result.filter = value;
            else if (['--rounds', '--samples', '--warmups', '--target-ms'].includes(flag)) result[flag === '--target-ms' ? 'targetMs' : flag.slice(2)] = Number(value);
            else throw Error(`Unknown option: ${flag}`);
        }
    }
    if (!['node', 'chrome', 'edge'].includes(result.environment)) throw Error('Environment must be node, chrome or edge.');
    for (const [key, min, max] of [
        ['rounds', 1, 10],
        ['samples', 1, 100],
        ['warmups', 0, 20],
        ['targetMs', 1, 1000],
    ]) {
        if (!Number.isInteger(result[key]) || result[key] < min || result[key] > max) throw Error(`Invalid ${key}.`);
    }
    return result;
}

async function memoryRun(config, operations) {
    if (!config.memory) return [];
    const results = [];
    // Warm the measurement boundary before retaining large fixtures.
    await operations.retain('linear', [2, 2], 'shared');
    await operations.release();
    for (const item of memoryCases) {
        const samples = kinds.map(() => []);
        const metadata = kinds.map(() => undefined);
        for (let sample = 0; sample < 3; sample++) {
            for (let j = 0; j < kinds.length; j++) {
                const index = (j + sample + config.round) % kinds.length;
                await operations.release();
                await operations.gc();
                const before = await operations.used();
                metadata[index] = await operations.retain(kinds[index], item.dimensions, item.payload);
                await operations.gc();
                samples[index].push((await operations.used()) - before);
            }
        }
        kinds.forEach((kind, index) => results.push({ ...item, kind, ...metadata[index], retainedBytes: samples[index] }));
    }
    await operations.release();
    await operations.gc();
    return results;
}

async function nodeRound(config) {
    const api = await import('./experiment.ts');
    const validation = await api.validate();
    emit({ event: 'validation', environment: 'node', round: config.round, ...validation });
    const results = await api.timings(config, (id) => emit({ event: 'case', round: config.round, id }));
    const memory = await memoryRun(config, {
        retain: api.retainMemoryFixture,
        release: api.releaseMemoryFixture,
        gc: () => {
            if (typeof globalThis.gc !== 'function') throw Error('Memory experiment requires --expose-gc.');
            globalThis.gc();
        },
        used: () => process.memoryUsage().heapUsed,
    });
    return {
        round: config.round,
        environment: { name: 'node', version: process.version, v8: process.versions.v8, flags: process.execArgv, memoryMetric: 'process.memoryUsage().heapUsed after full GC' },
        validation,
        results,
        memory,
    };
}

async function childNode(config) {
    const child = spawn(process.execPath, ['--expose-gc', '--import', 'tsx', script, '--child', JSON.stringify(config)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '',
        stderr = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
        stdout += chunk;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
        stderr += chunk;
    });
    const [code] = await once(child, 'close');
    if (code !== 0) throw Error(`Node round failed (${code}): ${stderr}\n${stdout}`);
    const events = stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    const result = events.find((event) => event.event === 'child-result');
    if (!result) throw Error('Node round did not return a result.');
    return result.report;
}

class CDP {
    constructor(socket) {
        this.socket = socket;
        this.sequence = 0;
        this.pending = new Map();
        socket.addEventListener('message', (event) => {
            const message = JSON.parse(String(event.data));
            const pending = this.pending.get(message.id);
            if (!pending) return;
            this.pending.delete(message.id);
            clearTimeout(pending.timer);
            if (message.error) pending.reject(Error(JSON.stringify(message.error)));
            else pending.resolve(message.result);
        });
        socket.addEventListener('close', () => {
            for (const pending of this.pending.values()) {
                clearTimeout(pending.timer);
                pending.reject(Error('Browser connection closed.'));
            }
            this.pending.clear();
        });
    }
    call(method, params = {}, sessionId, timeoutMs = 300000) {
        return new Promise((resolve, reject) => {
            const id = ++this.sequence;
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(Error(`Browser timeout: ${method}`));
            }, timeoutMs);
            this.pending.set(id, { resolve, reject, timer });
            this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        });
    }
}

async function removeOwnedProfile(profile) {
    const root = (await realpath(os.tmpdir())).toLowerCase();
    const target = await realpath(profile);
    if (!target.toLowerCase().startsWith(root + path.sep) || !path.basename(target).startsWith('mathjslab-storage-')) throw Error('Refusing to remove an unexpected profile path.');
    await rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

async function browserRound(config, bundle) {
    const executable = config.environment === 'chrome' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    const profile = await mkdtemp(path.join(os.tmpdir(), 'mathjslab-storage-'));
    const server = createServer((request, response) => {
        if (request.url === '/bundle.js') {
            response.writeHead(200, { 'Content-Type': 'text/javascript' });
            response.end(bundle);
        } else if (request.url === '/') {
            response.writeHead(200, { 'Content-Type': 'text/html' });
            response.end('<!doctype html><meta charset="utf-8"><title>Isolated storage experiment</title><script src="/bundle.js"></script>');
        } else {
            response.writeHead(404);
            response.end();
        }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    const flags = [
        '--headless',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-sync',
        '--disable-extensions',
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
        '--remote-debugging-port=0',
        '--remote-debugging-address=127.0.0.1',
        `--user-data-dir=${profile}`,
        'about:blank',
    ];
    let child, cdp;
    try {
        child = spawn(executable, flags, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        const endpoint = await new Promise((resolve, reject) => {
            let stderr = '';
            const timer = setTimeout(() => reject(Error(`Browser startup timeout: ${stderr.slice(-1500)}`)), 30000);
            child.once('error', (error) => {
                clearTimeout(timer);
                reject(error);
            });
            child.once('exit', (code) => {
                clearTimeout(timer);
                reject(Error(`Browser exited during startup (${code}): ${stderr.slice(-1500)}`));
            });
            child.stderr.on('data', (chunk) => {
                stderr += chunk.toString();
                const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/u);
                if (match) {
                    clearTimeout(timer);
                    resolve(match[1]);
                }
            });
        });
        const socket = new globalThis.WebSocket(endpoint);
        await new Promise((resolve, reject) => {
            socket.addEventListener('open', resolve, { once: true });
            socket.addEventListener('error', reject, { once: true });
        });
        cdp = new CDP(socket);
        const version = await cdp.call('Browser.getVersion');
        const target = await cdp.call('Target.createTarget', { url: `http://127.0.0.1:${address.port}/` });
        const { sessionId } = await cdp.call('Target.attachToTarget', { targetId: target.targetId, flatten: true });
        const evaluate = async (expression, timeoutMs = 300000) => {
            const result = await cdp.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId, timeoutMs);
            if (result.exceptionDetails) throw Error(`Browser evaluation failed: ${JSON.stringify(result.exceptionDetails)}`);
            return result.result.value;
        };
        for (let i = 0; i < 200; i++) {
            if (await evaluate('typeof StorageExperiment === "object"', 5000)) break;
            if (i === 199) throw Error('Experiment bundle did not load.');
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const validation = await evaluate('StorageExperiment.validate()');
        emit({ event: 'validation', environment: config.environment, round: config.round, ...validation });
        const results = await evaluate(`StorageExperiment.timings(${JSON.stringify(config)})`);
        await cdp.call('HeapProfiler.enable', {}, sessionId);
        const memory = await memoryRun(config, {
            retain: (kind, dimensions, payload) => evaluate(`StorageExperiment.retainMemoryFixture(${JSON.stringify(kind)},${JSON.stringify(dimensions)},${JSON.stringify(payload)})`),
            release: () => evaluate('StorageExperiment.releaseMemoryFixture()'),
            gc: () => cdp.call('HeapProfiler.collectGarbage', {}, sessionId),
            used: async () => (await cdp.call('Runtime.getHeapUsage', {}, sessionId)).usedSize,
        });
        return {
            round: config.round,
            environment: {
                name: config.environment,
                ...version,
                flags: flags.filter((flag) => !flag.startsWith('--user-data-dir')),
                memoryMetric: 'CDP Runtime.getHeapUsage.usedSize after HeapProfiler.collectGarbage',
            },
            validation,
            results,
            memory,
        };
    } finally {
        if (cdp) await cdp.call('Browser.close').catch(() => undefined);
        if (child && child.exitCode === null) {
            await Promise.race([once(child, 'exit'), new Promise((resolve) => setTimeout(resolve, 5000))]);
            if (child.exitCode === null) child.kill();
        }
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        await removeOwnedProfile(profile);
    }
}

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const i = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}
function aggregate(reports) {
    const timing = new Map(),
        memory = new Map();
    for (const report of reports) {
        for (const result of report.results) {
            const key = `${result.id}/${result.kind}`;
            if (!timing.has(key)) timing.set(key, []);
            timing.get(key).push(result);
        }
        for (const result of report.memory) {
            const key = `${result.id}/${result.kind}`;
            if (!memory.has(key)) memory.set(key, []);
            memory.get(key).push(result);
        }
    }
    const timings = [...timing.values()].map((items) => {
        const { id, kind, backend, precision } = items[0];
        const roundMediansMs = items.map((item) => item.timingMs.median);
        const roundRatios = items.map((item, round) => item.timingMs.median / reports[round].results.find((row) => row.id === id && row.kind === 'rows').timingMs.median);
        const pooled = summarize(items.flatMap((item) => item.samplesMs));
        return {
            id,
            kind,
            backend,
            precision,
            roundMediansMs,
            roundRatios,
            medianMs: pooled.median,
            madPercent: (pooled.mad / pooled.median) * 100,
            p95Ms: pooled.p95,
            samples: pooled.count,
            noisyRounds: items.filter((item) => item.timingMs.mad / item.timingMs.median > 0.1).length,
            direction: roundRatios.every((ratio) => ratio < 0.9) ? 'faster-every-round' : roundRatios.every((ratio) => ratio > 1.1) ? 'slower-every-round' : 'similar-or-variable',
        };
    });
    const memories = [...memory.values()].map((items) => {
        const { id, kind, dimensions, payload, length, containerArrays } = items[0];
        const samples = items.flatMap((item) => item.retainedBytes);
        const middle = median(samples);
        return {
            id,
            kind,
            dimensions,
            payload,
            length,
            containerArrays,
            medianBytes: middle,
            minBytes: Math.min(...samples),
            maxBytes: Math.max(...samples),
            madBytes: median(samples.map((value) => Math.abs(value - middle))),
            samples: samples.length,
        };
    });
    return { timings, memory: memories };
}

if (process.argv[2] === '--child') {
    emit({ event: 'child-result', report: await nodeRound(JSON.parse(process.argv[3])) });
} else {
    const options = optionsOf(process.argv.slice(2));
    if (options.help) {
        console.log(
            'Isolated storage models; stdout only. Run: node --import tsx test/experiments/multiarray-storage/run.mjs --environment node|chrome|edge [--rounds 3 --samples 9 --warmups 3 --target-ms 10 --filter ID --no-memory --raw]',
        );
    } else {
        const sourceFiles = ['layouts.ts', 'experiment.ts', 'run.mjs'];
        const sourceHash = createHash('sha256')
            .update((await Promise.all(sourceFiles.map((file) => readFile(path.join(directory, file))))).reduce((all, bytes) => Buffer.concat([all, bytes]), Buffer.alloc(0)))
            .digest('hex');
        const bundle =
            options.environment === 'node'
                ? undefined
                : (
                      await build({
                          entryPoints: [path.join(directory, 'experiment.ts')],
                          bundle: true,
                          write: false,
                          platform: 'browser',
                          format: 'iife',
                          globalName: 'StorageExperiment',
                          target: 'es2022',
                          logLevel: 'silent',
                      })
                  ).outputFiles[0].text;
        const reports = [];
        for (let round = 0; round < options.rounds; round++) {
            emit({ event: 'round-start', environment: options.environment, round });
            reports.push(options.environment === 'node' ? await childNode({ ...options, round }) : await browserRound({ ...options, round }, bundle));
            emit({ event: 'round-complete', environment: options.environment, round, cases: reports.at(-1).results.length / 3, validation: reports.at(-1).validation });
        }
        const result = {
            event: 'result',
            scope: 'isolated rectangular reference containers; not an engine migration or a live MultiArray.array facade',
            sourceHash,
            options,
            host: { cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, platform: process.platform, arch: process.arch, release: os.release(), totalMemory: os.totalmem() },
            environments: reports.map((report) => report.environment),
            validation: reports.map((report) => report.validation),
            ...aggregate(reports),
            ...(options.raw ? { raw: reports } : {}),
        };
        emit(result);
    }
}
