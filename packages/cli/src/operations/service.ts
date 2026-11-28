import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import type { CommandContext } from '@vian/core';

export function renderUserUnit(executable: string, script?: string): string {
  const quote = (path: string) => {
    if (/[\r\n]/.test(path) || !path.startsWith('/')) throw new Error('Service command paths must be absolute');
    const escaped = path.replaceAll('%', '%%').replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    return /\s|"/.test(escaped) ? `"${escaped}"` : escaped;
  };
  const command = [quote(executable), ...(script ? [quote(script)] : [])].join(' ');
  return `[Unit]\nDescription=Vian bot daemon\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=exec\nExecStart=${command} daemon --foreground\nRestart=on-failure\nRestartSec=3\n\n[Install]\nWantedBy=default.target\n`;
}

export async function serviceCommand(verb: string, context: CommandContext, run = async (command: string, args: string[]) => {
  if (process.env.VIAN_USER_SERVICE === 'off') throw new Error('The user service is disabled in this environment (VIAN_USER_SERVICE=off)');
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => stdout += chunk);
  child.stderr.on('data', chunk => stderr += chunk);
  const code = await new Promise<number>(resolve => child.on('close', result => resolve(result ?? 1)));
  return { code, stdout, stderr };
}, options: { unitDir?: string; executable?: string } = {}): Promise<number> {
  const unitDir = options.unitDir ?? join(homedir(), '.config/systemd/user');
  const unitPath = join(unitDir, 'vian.service');
  if (verb === 'uninstall') {
    try { await access(unitPath); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      context.stdout('Vian user service is not installed.\n');
      return 0;
    }
    const disabled = await run('systemctl', ['--user', 'disable', '--now', 'vian.service']);
    if (disabled.code) throw new Error(disabled.stderr || 'systemctl disable failed');
    await rm(unitPath);
    const reload = await run('systemctl', ['--user', 'daemon-reload']);
    if (reload.code) throw new Error(reload.stderr || 'systemctl daemon-reload failed');
    context.stdout(`Removed ${unitPath}\n`);
    return 0;
  }
  if (verb === 'install') {
    if (!options.executable && /\/packages\/cli\/src\/main\.ts$/.test(Bun.main) && !Bun.main.includes('/.vian-app/')) throw new Error('Install Vian before installing the service');
    await mkdir(unitDir, { recursive: true, mode: 0o700 });
    const installedSourceAt = Bun.main.lastIndexOf('/.vian-app/');
    // An installed copy runs through its wrapper, which reads .vian-app/bun-path at each start,
    // so a Bun upgrade or a release that picks another Bun needs no new unit.
    const wrapper = installedSourceAt >= 0 ? `${Bun.main.slice(0, installedSourceAt)}/vian` : undefined;
    const executable = options.executable ?? wrapper ?? process.execPath;
    const script = options.executable || wrapper ? undefined : /\.(?:js|ts)$/.test(Bun.main) ? Bun.main : undefined;
    await writeFile(unitPath, renderUserUnit(executable, script), { mode: 0o600 });
    const reload = await run('systemctl', ['--user', 'daemon-reload']);
    if (reload.code) throw new Error(reload.stderr || 'systemctl daemon-reload failed');
    const enabled = await run('systemctl', ['--user', 'enable', 'vian.service']);
    if (enabled.code) throw new Error(enabled.stderr || 'systemctl enable failed');
    context.stdout(`Installed ${unitPath}\nFor operation after logout, enable user lingering with: loginctl enable-linger ${process.env.USER ?? '<user>'}\n`);
    return 0;
  }
  const result = await run('systemctl', ['--user', verb, 'vian.service']);
  if (result.code) throw new Error(result.stderr || `systemctl ${verb} failed`);
  context.stdout(result.stdout || `Service ${verb} completed\n`);
  return 0;
}
