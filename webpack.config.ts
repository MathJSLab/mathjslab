/**
 * webpack.config.ts: Webpack configuration factory.
 */
import fs from 'node:fs';
import path from 'node:path';
import webpack from 'webpack';
import { LicenseWebpackPlugin } from 'license-webpack-plugin';
import { BundleAnalyzerPlugin } from 'webpack-bundle-analyzer';
import buildConfig from './build.config.json';

/**
 * Build configuration set (production/development/test/etc.).
 */
type BuildConfigSet = {
    /**
     * Output bundle configuration list.
     */
    bundle: string[];
    /**
     * Webpack Analyzer Plugin options.
     * - `"analyzer": false` - Does not generate report.
     * - `"analyzer": { [analyser options] }` - Webpack Analyzer Plugin
     * options.
     * - The `analyzer.bundle` option consists of an array of individual
     * bundle options. Must be of the same size of output bundle
     * configurations list.
     */
    analyzer:
        | boolean
        | {
              openAnalyzer: boolean;
              bundle?: Record<string, unknown>[];
          };
};

type BuildConfig = {
    production: BuildConfigSet;
    development: BuildConfigSet;
};

export const WebpackConfiguration: webpack.Configuration[] = [
    /* 1. Build for UMD and ES2015 target (legacy browser environments). */
    {
        name: 'web.umd2015',
        entry: path.join(__dirname, 'src', 'lib.es2015.ts'),
        target: ['web', 'es2015'],
        output: {
            library: {
                type: 'umd',
                // umdNamedDefine: true,
            },
        },
        module: {
            rules: [
                {
                    use: {
                        options: {
                            configFile: 'tsconfig.cjs.es2015.json',
                        },
                    },
                    exclude: [/^lib\-node.*/],
                },
            ],
        },
        resolve: {
            alias: {
                'decimal.js': require.resolve('decimal.js'),
            },
        },
    },
    /* 2. Build for CommonJS and ES2015 target (legacy node environments). */
    {
        name: 'node.cjs2015',
        entry: path.join(__dirname, 'src', 'lib-node.es2015.ts'),
        target: ['node', 'es2015'],
        output: {
            library: {
                type: 'commonjs',
            },
        },
        module: {
            rules: [
                {
                    use: {
                        options: {
                            configFile: 'tsconfig.cjs.es2015.json',
                        },
                    },
                },
            ],
        },
        resolve: {
            alias: {
                'decimal.js': require.resolve('decimal.js'),
            },
        },
    },
    /* 3. Build for UMD and ES2022 target (modern compatible browser environments). */
    {
        name: 'web.umd2022',
        entry: path.join(__dirname, 'src', 'lib-core.ts'),
        target: ['web', 'es2022'],
        output: {
            library: {
                type: 'umd2',
                umdNamedDefine: true,
            },
        },
        module: {
            rules: [
                {
                    use: {
                        options: {
                            configFile: 'tsconfig.cjs.es2022.json',
                        },
                    },
                    exclude: [/.*\.es2015\.ts$/, /^lib\-node.*/],
                },
            ],
        },
        resolve: {
            alias: {
                'decimal.js': require.resolve('decimal.js'),
            },
        },
    },
    /* 4. Build for CommonJS and ES2022 target (modern compatible node environments). */
    {
        name: 'node.cjs2022',
        entry: path.join(__dirname, 'src', 'lib-node.ts'),
        target: ['node', 'es2022'],
        output: {
            library: {
                type: 'commonjs2',
            },
        },
        module: {
            rules: [
                {
                    use: {
                        options: {
                            configFile: 'tsconfig.cjs.es2022.json',
                        },
                    },
                    exclude: [/.*\.es2015\.ts$/],
                },
            ],
        },
        resolve: {
            alias: {
                'decimal.js': require.resolve('decimal.js'),
            },
        },
    },
    /* 5. Build for ESM and ES2022 target (modern browser environments). */
    {
        name: 'web.esm2022',
        entry: path.join(__dirname, 'src', 'lib-core.ts'),
        target: ['web', 'es2022'],
        output: {
            library: {
                type: 'module',
            },
        },
        module: {
            rules: [
                {
                    use: {
                        options: {
                            configFile: 'tsconfig.esm.es2022.json',
                        },
                    },
                    exclude: [/.*\.es2015\.ts$/, /^lib\-node.*/],
                },
            ],
        },
    },
    /* 6. Build for ESM and ES2022 target (modern node environments). */
    {
        name: 'node.esm2022',
        entry: path.join(__dirname, 'src', 'lib-node.ts'),
        target: ['node', 'es2022'],
        output: {
            library: {
                type: 'module',
            },
        },
        module: {
            rules: [
                {
                    use: {
                        options: {
                            configFile: 'tsconfig.esm.es2022.json',
                        },
                    },
                    exclude: [/.*\.es2015\.ts$/],
                },
            ],
        },
    },
    /* 7. Platform-neutral asynchronous runtime contracts and in-process host. */
    {
        name: 'runtime.esm2022',
        entry: path.join(__dirname, 'src', 'runtime.ts'),
        target: ['web', 'es2022'],
        output: { library: { type: 'module' } },
        module: { rules: [{ use: { options: { configFile: 'tsconfig.esm.es2022.json' } }, exclude: [/.*\.es2015\.ts$/, /^lib\-node.*/] }] },
    },
    /* 8. Browser Dedicated Worker runtime. */
    {
        name: 'runtime-browser.esm2022',
        entry: path.join(__dirname, 'src', 'runtime-browser.ts'),
        target: ['web', 'es2022'],
        output: { library: { type: 'module' } },
        module: {
            rules: [
                { use: { options: { configFile: 'tsconfig.esm.es2022.json' } }, exclude: [/.*\.es2015\.ts$/, /^lib\-node.*/] },
                { test: /BrowserRuntime\.ts$/, parser: { importMeta: false } },
            ],
        },
    },
    /* 9. Node worker_threads runtime. */
    {
        name: 'runtime-node.esm2022',
        entry: path.join(__dirname, 'src', 'runtime-node.ts'),
        target: ['node', 'es2022'],
        output: { library: { type: 'module' } },
        module: {
            rules: [
                { use: { options: { configFile: 'tsconfig.esm.es2022.json' } }, exclude: [/.*\.es2015\.ts$/] },
                { test: /NodeRuntime\.ts$/, parser: { importMeta: false } },
            ],
        },
    },
    /* 10. Node worker_threads entrypoint. */
    {
        name: 'runtime-node-worker.esm2022',
        entry: path.join(__dirname, 'src', 'runtime-node.worker.ts'),
        target: ['node', 'es2022'],
        output: { library: { type: 'module' } },
        module: { rules: [{ use: { options: { configFile: 'tsconfig.esm.es2022.json' } }, exclude: [/.*\.es2015\.ts$/] }] },
    },
    /* 11. Explicit browser Worker entrypoint for hosts that construct URLs. */
    {
        name: 'runtime-worker.esm2022',
        entry: path.join(__dirname, 'src', 'runtime-browser.worker.ts'),
        target: ['webworker', 'es2022'],
        output: { library: { type: 'module' } },
        module: { rules: [{ use: { options: { configFile: 'tsconfig.esm.es2022.json' } }, exclude: [/.*\.es2015\.ts$/, /^lib\-node.*/] }] },
    },
    /* 12. Build development mode. It's for CommonJS and ES2022 target (modern compatible node environments). */
    {
        name: 'cjs.dev',
        entry: path.join(__dirname, 'src', 'lib-node.ts'),
        target: ['node', 'es2022'],
        output: {
            library: {
                type: 'commonjs2',
            },
        },
        module: {
            rules: [
                {
                    use: {
                        options: {
                            configFile: 'tsconfig.cjs.es2022.json',
                        },
                    },
                    exclude: [/.*\.es2015\.ts$/],
                },
            ],
        },
        resolve: {
            alias: {
                'decimal.js': require.resolve('decimal.js'),
            },
        },
    },
];

export default (env: any, argv: any): webpack.Configuration[] => {
    const mode = (argv.mode || 'production') as 'production' | 'development';
    const isProduction = mode === 'production';
    const buildConfiguration = (buildConfig as unknown as BuildConfig)[mode];
    const exclude = ['node_modules', 'lib', 'report', 'res', 'script', /.*\.spec\.[jt]s$/].map((dir) => (typeof dir === 'string' ? path.join(__dirname, dir) : dir));
    console.log(`Running Webpack (configuration: ${__filename} ...`);
    console.warn(`Build environment variables:`);
    console.table(env);
    const requestedBundle = typeof env?.MATHJSLAB_BUNDLE === 'string' ? env.MATHJSLAB_BUNDLE : undefined;
    if (requestedBundle && !buildConfiguration.bundle.includes(requestedBundle)) {
        throw new Error(`Bundle '${requestedBundle}' is not configured for ${mode} builds.`);
    }
    const selectedBundles = requestedBundle ? [requestedBundle] : buildConfiguration.bundle;
    const bundlesConfiguration = WebpackConfiguration.filter((config) => selectedBundles.includes(config.name!));
    console.log(`Building the following ${bundlesConfiguration.length === 1 ? `${mode} bundle` : `${bundlesConfiguration.length} ${mode} bundles`}:`);
    return bundlesConfiguration.map((config, index) => {
        console.log(`${index + 1}. ${config.name}`);
        config.mode = mode;
        if (config.name!.startsWith('runtime')) {
            // Keep runtime callbacks and values in the same core module instance
            // as consumers importing mathjslab or mathjslab/core.
            config.externalsType = 'module';
            const coreModule =
                config.name === 'runtime-worker.esm2022' ? './mathjslab.web.esm2022.js' : config.name === 'runtime-node-worker.esm2022' ? './mathjslab.node.esm2022.js' : 'mathjslab/core';
            config.externals = { './lib-core': coreModule };
        }
        config.output!.path = path.join(__dirname, 'lib');
        const extension = config.name!.startsWith('node.cjs') ? 'cjs' : 'js';
        config.output!.filename = `mathjslab.${config.name}.${extension}`;
        // @ts-expect-error ignore
        if (config.output.library.type === 'module') {
            config.output!.module = true;
            // @ts-expect-error ignore
        } else if (config.output.library.type.startsWith('umd')) {
            // @ts-expect-error ignore
            config.output!.library.name = 'mathjslab';
            config.output!.globalObject = 'globalThis';
            // @ts-expect-error ignore
        } else if (config.output.library.type.startsWith('commonjs')) {
            // Named exports match the ESM entry; retain the historical namespace below.
        } else {
            // @ts-expect-error ignore
            throw new Error(`invalid output.library.type: '${config.output.library.type}'`);
        }
        // @ts-expect-error ignore
        config.module.rules[0].test = /\.ts$/;
        // @ts-expect-error ignore
        config.module.rules[0].use.loader = 'ts-loader';
        // @ts-expect-error ignore
        config.module.rules[0].use.options.compiler = '@typescript/native';
        // @ts-expect-error ignore
        if (Array.isArray(config.module.rules[0].exclude)) {
            // @ts-expect-error ignore
            config.module.rules[0].exclude.push(...exclude);
        }
        // @ts-expect-error ignore
        else if (typeof config.module.rules[0].exclude === 'undefined') {
            // @ts-expect-error ignore
            config.module.rules[0].exclude = exclude;
            // @ts-expect-error ignore
        } else if (config.module.rules[0].exclude.constructor.name === 'RegExp' || typeof config.module.rules[0].exclude === 'string') {
            // @ts-expect-error ignore
            config.module.rules[0].exclude = [exclude];
        } else {
            // @ts-expect-error ignore
            throw new Error(`invalid "exclude" parameter at configuration[${index}]: ${config.module.rules[0].exclude}`);
        }
        const extensions = ['.ts', '.js'];
        if (typeof config.resolve === 'object') {
            config.resolve.extensions = extensions;
        } else {
            config.resolve = { extensions };
        }
        config.plugins = [
            config.name!.startsWith('node.cjs') ? new webpack.BannerPlugin({ banner: 'module.exports.mathjslab = module.exports;', raw: true, footer: true }) : undefined,
            isProduction
                ? (new LicenseWebpackPlugin({
                      perChunkOutput: false,
                      outputFilename: `${config.output!.filename}.LICENSE.txt`,
                      addBanner: false,
                      additionalModules: [
                          {
                              name: 'mathjslab',
                              directory: './',
                          },
                          {
                              name: 'decimal.js',
                              directory: './node_modules/decimal.js',
                          },
                      ],
                      licenseTextOverrides: {
                          antlr4: fs.readFileSync(path.resolve(__dirname, 'res', 'antlr-LICENSE.md'), 'utf-8'),
                      },
                  }) as unknown as webpack.WebpackPluginInstance)
                : undefined,
        ];
        if (typeof buildConfiguration.analyzer !== 'undefined') {
            if (buildConfiguration.analyzer) {
                let options: BundleAnalyzerPlugin.Options = {
                    analyzerMode: 'static',
                    openAnalyzer: true,
                    generateStatsFile: true,
                    defaultSizes: 'stat',
                    statsFilename: `../report/${config.name}.stats.json`,
                    reportFilename: `../report/${config.name}.html`,
                };
                if (typeof buildConfiguration.analyzer === 'object') {
                    if (typeof buildConfiguration.analyzer.bundle !== 'undefined') {
                        if (Array.isArray(buildConfiguration.analyzer.bundle)) {
                            const bundleOptions = buildConfiguration.analyzer.bundle[buildConfiguration.bundle.indexOf(config.name!)];
                            const analyzerConfiguration = JSON.parse(JSON.stringify(buildConfiguration.analyzer));
                            delete analyzerConfiguration.bundle;
                            options = Object.assign(options, analyzerConfiguration);
                            options = Object.assign(options, bundleOptions);
                        } else {
                            throw new Error(`invalid buildConfiguration.analyzer.bundle: '${buildConfiguration.analyzer.bundle}'\nMust be an Array os Object.`);
                        }
                    } else {
                        options = Object.assign(options, buildConfiguration.analyzer);
                    }
                }
                config.plugins.push(new BundleAnalyzerPlugin(options));
            }
        }
        return config;
    });
};
