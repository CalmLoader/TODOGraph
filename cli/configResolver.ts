import { promises as fs } from 'fs';
import { homedir } from 'os';
import { join, resolve } from 'path';

export interface ResolvedCliConfig {
  configRoot: string;
  configRootSource: 'env' | 'default';
  dataDir: string;
  dataDirSource: 'flag' | 'app-config' | 'default';
  appConfigPath: string;
  runtimePath: string;
}

export interface ResolveCliConfigOptions {
  dataDirFlag?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
  cwd?: string;
}

export function getDefaultConfigRoot(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir()
): string {
  if (platform === 'win32') {
    const appData =
      env.APPDATA && env.APPDATA.trim()
        ? env.APPDATA
        : join(home, 'AppData', 'Roaming');
    return join(appData, 'TODOGraph');
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'TODOGraph');
  }
  const xdg =
    env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim()
      ? env.XDG_CONFIG_HOME
      : join(home, '.config');
  return join(xdg, 'TODOGraph');
}

/**
 * Resolves the same active data directory as the desktop application:
 * `TODOGRAPH_USER_DATA_DIR` overrides the config root, `app-config.json`
 * contributes a custom `dataDir`, and `--data-dir` overrides everything.
 */
export async function resolveCliConfig(
  options: ResolveCliConfigOptions = {}
): Promise<ResolvedCliConfig> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.homeDir ?? homedir();
  const cwd = options.cwd ?? process.cwd();

  const envRoot =
    env.TODOGRAPH_USER_DATA_DIR && env.TODOGRAPH_USER_DATA_DIR.trim()
      ? resolve(cwd, env.TODOGRAPH_USER_DATA_DIR.trim())
      : null;
  const configRoot = envRoot ?? getDefaultConfigRoot(env, platform, home);
  const configRootSource: 'env' | 'default' = envRoot ? 'env' : 'default';
  const appConfigPath = join(configRoot, 'app-config.json');
  const runtimePath = join(configRoot, 'runtime.json');

  const flag = options.dataDirFlag?.trim();
  if (flag) {
    return {
      configRoot,
      configRootSource,
      dataDir: resolve(cwd, flag),
      dataDirSource: 'flag',
      appConfigPath,
      runtimePath
    };
  }

  let configuredDataDir = '';
  try {
    const raw = await fs.readFile(appConfigPath, 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const candidate = (parsed as Record<string, unknown>).dataDir;
      if (typeof candidate === 'string') configuredDataDir = candidate.trim();
    }
  } catch {
    // Missing or invalid app-config.json -> defaults
  }

  if (configuredDataDir) {
    return {
      configRoot,
      configRootSource,
      dataDir: resolve(cwd, configuredDataDir),
      dataDirSource: 'app-config',
      appConfigPath,
      runtimePath
    };
  }

  return {
    configRoot,
    configRootSource,
    dataDir: configRoot,
    dataDirSource: 'default',
    appConfigPath,
    runtimePath
  };
}