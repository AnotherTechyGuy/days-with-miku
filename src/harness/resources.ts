import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DefaultPackageManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import type { AppConfig } from '../config.js';

export interface ResourceInfo {
  directory: string;
  mcpConfig: string;
  packages: { source: string; installed: boolean }[];
}

// Pi's built-in MCP extension also resolves its credentials/config through this
// process-level setting. A backend process owns exactly one Miku data directory.
export function configurePiDirectory(dataDir: string): string {
  const directory = resolve(dataDir, 'pi');
  mkdirSync(directory, { recursive: true });
  process.env.PI_CODING_AGENT_DIR = directory;
  return directory;
}

export class PiResources {
  readonly directory: string;
  private changing = false;

  constructor(private readonly config: AppConfig) {
    this.directory = resolve(config.dataDir, 'pi');
  }

  private manager() {
    mkdirSync(this.directory, { recursive: true });
    // Shared explicit installs only. Do not execute project-local resources merely
    // because an agent was asked to read a new directory.
    const settings = SettingsManager.create(this.config.workspace, this.directory, { projectTrusted: false });
    const errors = settings.drainErrors();
    if (errors.length) throw new Error('Pi settings.json 无法读取，请检查共享资源目录中的配置。');
    return { settings, packages: new DefaultPackageManager({ cwd: this.config.workspace, agentDir: this.directory, settingsManager: settings }) };
  }

  list(): ResourceInfo {
    return { directory: this.directory, mcpConfig: resolve(this.directory, 'mcp.json'),
      packages: this.manager().packages.listConfiguredPackages().filter(item => item.scope === 'user')
        .map(item => ({ source: item.source, installed: Boolean(item.installedPath) })) };
  }

  async change(action: 'install' | 'remove', source: string): Promise<ResourceInfo> {
    if (this.changing) throw new Error('正在修改共享扩展，请等待当前安装或移除完成。');
    if (!source.trim()) throw new Error('请提供 Pi package 来源或本地路径。');
    this.changing = true;
    try {
      const { settings, packages } = this.manager();
      if (action === 'install') await packages.installAndPersist(source);
      else {
        // Pi stores local package sources relative to agentDir. A source copied
        // from the list must resolve there; a new path resolves in the project.
        const listed = packages.listConfiguredPackages().some(item => item.scope === 'user' && item.source === source);
        const remover = listed ? new DefaultPackageManager({ cwd: this.directory, agentDir: this.directory, settingsManager: settings }) : packages;
        if (!await remover.removeAndPersist(source)) throw new Error('此来源未安装；请用 resources 查看原始来源。');
      }
      await settings.flush();
      if (settings.drainErrors().length) throw new Error('Pi 资源配置未能保存，请检查共享目录权限。');
      return this.list();
    } finally { this.changing = false; }
  }
}
