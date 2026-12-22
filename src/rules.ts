/**
 * Everything here comes from public reports. Each entry has its source.
 *
 * Signatures and hosts carry a "~" that is removed below. Without it, malware scanners would report this file.
 */
const unmark = (text: string): string => text.replaceAll('~', '')

/** Published only to attack people, so every version is malicious. Source: https://github.com/OpenSourceMalware/PolinRider */
const FAKE_PACKAGES = new Set([
  'tailwindcss-style-animate',
  'tailwind-mainanimation',
  'tailwind-autoanimation',
  'tailwind-animationbased',
  'tailwindcss-typography-style',
  'tailwindcss-style-modify',
  'tailwindcss-animate-style',
])

/** Real packages with hijacked releases. Only these versions are malicious. */
const HIJACKED_RELEASES = new Map(Object.entries({
  // https://osv.dev/vulnerability/MAL-2026-5546
  '@common-stack/generate-plugin':
    '9.0.2-alpha.21 9.0.2-alpha.22 9.0.2-alpha.23 9.0.2-alpha.24 9.0.4-alpha.0 9.0.4-alpha.1 9.0.5-alpha.0 ' +
    '9.0.5-alpha.1 9.0.5-alpha.2 9.0.5-alpha.3 9.0.5-alpha.4 9.0.5-alpha.5 9.0.6-alpha.0 9.0.6-alpha.1 10.0.1-alpha.0',

  // https://www.stepsecurity.io/blog/binding-gyp-npm-supply-chain-attack-spreads-like-worm
  '@evolvconsulting/evolv-coder-lite': '1.2.0',
  '@jagreehal/workflow': '1.16.1',
  '@vapi-ai/server-sdk': '0.11.1 0.11.2 1.2.1 1.2.2',
  'ai-sdk-ollama': '0.13.1 1.1.1 2.2.1 3.8.5',
  autotel: '2.26.4 3.4.3',
  'autotel-adapters': '0.3.5',
  'autotel-audit': '0.1.15',
  'autotel-aws': '0.13.10',
  'autotel-backends': '2.12.26',
  'autotel-cli': '0.8.14',
  'autotel-cloudflare': '2.18.16',
  'autotel-devtools': '0.1.1 1.0.4 2.1.1 3.0.2 4.0.1 5.1.1 6.1.2',
  'autotel-drizzle': '0.0.27',
  'autotel-edge': '3.16.13',
  'autotel-eventcatalog': '1.0.1 2.0.1 3.0.1 4.0.2 5.0.1',
  'autotel-hono': '0.4.26',
  'autotel-mcp': '0.1.14 2.0.1 3.0.1 4.0.1 5.0.1 6.0.1 7.0.1 8.0.1 9.0.1 10.0.1 11.0.1 13.0.1 14.0.1 15.0.2 16.0.1 17.0.2 18.0.1 19.0.1 20.0.1 21.1.1 22.0.1 23.0.1 24.0.1 25.0.1 26.0.2 27.0.1 28.0.3',
  'autotel-mcp-instrumentation': '29.0.2 30.0.5 31.0.1 32.0.1 33.0.2 34.0.1',
  'autotel-mongoose': '0.0.3 1.0.2 2.0.5 3.0.1 4.0.1 5.0.2 6.0.1',
  'autotel-pact': '0.2.2 1.0.3',
  'autotel-playwright': '0.4.32',
  'autotel-plugins': '0.19.26',
  'autotel-sentry': '0.5.13',
  'autotel-subscribers': '4.1.1 5.0.1 6.0.1 7.0.1 8.0.1 9.0.1 10.0.1 11.0.1 12.0.1 13.0.1 14.1.1 15.0.1 16.0.2 17.0.1 18.0.3 19.0.1 20.0.1 21.0.1 22.0.2 23.0.2 24.0.1 25.0.1 26.0.1 27.0.2 28.0.2 29.0.6 30.0.4 31.1.4',
  'autotel-tanstack': '1.13.27',
  'autotel-terminal': '2.1.1 3.0.1 4.0.2 5.0.1 6.0.3 7.0.1 8.0.1 9.0.1 10.0.2 11.0.1 12.0.1 13.0.1 14.0.1 15.0.2 16.0.2 17.0.10 18.0.4 19.0.8 20.0.2 21.0.1 22.0.2 23.0.3',
  'autotel-vitest': '0.4.26',
  'autotel-web': '1.12.2',
  awaitly: '1.33.3',
  'awaitly-analyze': '0.24.2 1.1.1 2.0.1 3.0.1 4.0.1 5.0.1 6.0.1 7.0.1 8.0.1',
  'awaitly-libsql': '0.1.1 1.0.1 2.0.1 3.0.1 4.0.1 5.0.1 6.0.1 7.0.1 8.0.1 9.0.1 10.0.1 11.0.1 12.0.1 13.0.1 14.0.1 15.0.1 16.0.1 17.0.1 18.1.1 19.0.1 20.0.1 21.0.1 22.0.1',
  'awaitly-mongo': '0.1.1 1.0.1 2.0.1 3.0.1 4.0.1 5.0.1 6.0.1 7.0.1 8.0.1 9.1.1 10.0.1 11.0.1 12.0.1 13.0.1 14.0.1 15.0.1 16.0.1 17.0.1 18.0.1 19.1.1 20.0.1 21.0.1 22.0.1 23.0.1',
  'awaitly-postgres': '0.1.1 1.0.1 2.0.1 3.0.2 4.0.1 5.0.1 6.0.1 7.0.1 8.0.1 9.0.1 10.0.1 11.0.1 12.0.1 13.0.1 14.0.1 15.0.1 16.0.1 17.0.1 18.0.1 19.1.1 20.0.1 21.0.1 22.0.1 23.0.1',
  'awaitly-visualizer': '1.0.1 2.0.2 3.0.1 4.0.1 5.0.1 6.0.1 7.0.1 8.0.1 9.0.1 10.0.1 11.0.1 12.0.1 13.0.1 14.0.1 15.0.1 16.0.1 17.0.1 18.1.1 19.0.1 20.0.2 21.0.1 22.0.2',
  'effect-analyzer': '0.3.1',
  'eslint-plugin-awaitly': '0.17.1 1.0.1',
  'eslint-plugin-executable-stories-jest': '1.2.1 2.1.8',
  'eslint-plugin-executable-stories-playwright': '1.2.1 2.1.8',
  'eslint-plugin-executable-stories-vitest': '1.2.1 2.1.8',
  'executable-stories-cypress': '3.1.1 4.0.1 5.0.1 6.1.1 7.0.3 8.3.2',
  'executable-stories-demo': '0.1.11',
  'executable-stories-formatters': '0.11.2',
  'executable-stories-init': '0.1.2',
  'executable-stories-jest': '3.1.1 4.0.1 5.0.1 6.1.1 7.0.3 8.3.2',
  'executable-stories-mcp': '0.3.3',
  'executable-stories-playwright': '3.1.1 4.0.1 5.0.1 6.1.1 7.0.3 8.4.3',
  'executable-stories-react': '0.1.7',
  'executable-stories-vitest': '2.0.1 3.1.1 4.0.1 5.0.1 6.1.1 7.0.3 8.3.3',
  'http-uploader-dev': '1.0.7',
  mountly: '0.2.2',
  'mountly-tailwind': '0.1.3',
  'node-env-resolver': '6.5.1',
  'node-env-resolver-aws': '9.1.2 10.0.1 11.0.1 12.0.1',
  'node-env-resolver-dotenvx': '1.0.1 2.0.1',
  'node-env-resolver-nextjs': '7.4.2',
  'node-env-resolver-vite': '2.4.2',
  'wrangler-deploy': '1.5.5',
}).map(([name, versions]) => [name, new Set(versions.split(' '))]))

export function isMalicious(name: string, version: string): boolean {
  return FAKE_PACKAGES.has(name) || HIJACKED_RELEASES.get(name)?.has(version) === true
}

/** Strings that only the malicious code contains. */
export const MALWARE_SIGNATURES = [
  // https://github.com/OpenSourceMalware/PolinRider
  'rmcej~%otb%',
  'Cot%3t~=shtP',
  '_$_1~e42',
  "global['~!']",
  "global['~_V']",
  // https://github.com/orgs/community/discussions/188732
  'eval(~proxyInfo)',
  // https://www.stepsecurity.io/blog/binding-gyp-npm-supply-chain-attack-spreads-like-worm
  'globalThis.~getBunPath',
  'thebeautiful~marchoftime',
  'IfYouInvalidateThisToken~ItWillNukeTheComputerOfTheOwner',
  'Miasma - The ~Spreading Blight',
].map(unmark)

/** Servers that delivered malicious code or collected stolen data. */
export const MALWARE_HOSTS = [
  // https://github.com/OpenSourceMalware/PolinRider
  '260120~.vercel.app',
  'default-configuration~.vercel.app',
  'vscode-bootstrapper~.vercel.app',
  'vscode-load-config~.vercel.app',
  'vscode-settings-bootstrap~.vercel.app',
  'vscode-settings-config~.vercel.app',
  // https://safedep.io/oob-moika-tech-dependency-confusion-campaign/
  'oob~.moika.tech',
].map(unmark)

/** The project id that every copy of a malicious VS Code template carries. Source: https://github.com/OpenSourceMalware/PolinRider */
export const MALWARE_TEMPLATE_ID = unmark('e9b53a7c-2342~-4b15-b02d-bd8b8f6a03f9')

/** Scripts that a worm leaves behind, to add its code to more repositories. Source: https://github.com/OpenSourceMalware/PolinRider */
export const PUSH_SCRIPTS = ['temp_auto~_push.bat', 'config.bat'].map(unmark)

/** Files that a worm adds to a repository, and starts from editor settings. Source: the StepSecurity report above. */
export const WORM_FILES = ['.claude/setup.mjs', '.vscode/setup.mjs', '.github/setup.js']
