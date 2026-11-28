import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'bun:test';

// The installer may install Bun into $BUN_INSTALL. Tests give it a private HOME and BUN_INSTALL,
// and a PATH whose only Bun is the one running the tests, so the host's Bun is never touched.
async function isolatedEnv(root: string, bun = process.execPath): Promise<Record<string, string>> {
  const tools = join(root, 'tools');
  await mkdir(tools, { recursive: true });
  await symlink(bun, join(tools, 'bun'));
  const { XDG_RUNTIME_DIR: _r, DBUS_SESSION_BUS_ADDRESS: _d, ...env } = process.env as Record<string, string>;
  return { ...env, HOME: join(root, 'home'), BUN_INSTALL: join(root, 'home', '.bun'), PATH: `${tools}:/usr/bin:/bin` };
}

test('installer verifies a release asset before replacing the command', async () => {
  if (process.platform !== 'linux' || process.arch !== 'x64') return;
  const root = await mkdtemp(join(tmpdir(), 'vian-installer-'));
  const release = join(root, 'release');
  const bin = join(root, 'bin');
  const asset = 'vian-linux-x64';
  const binary = '#!/bin/sh\n[ "$1" = "--help" ]\n';
  const checksum = createHash('sha256').update(binary).digest('hex');
  try {
    await mkdir(release);
    await writeFile(join(release, asset), binary);
    await chmod(join(release, asset), 0o755);
    await writeFile(join(release, 'SHA256SUMS'), `${checksum}  ${asset}\n`);
    const env = await isolatedEnv(root);
    const run = async () => {
      const args = ['sh', resolve('install.sh'), '--version', 'v-test', '--dir', bin, '--base-url', `file://${release}`];
      args.push('--runtime', 'standalone');
      const child = Bun.spawn(args, { stdout: 'pipe', stderr: 'pipe', env });
      const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
      return { code, stdout, stderr };
    };
    const good = await run();
    expect(good.code).toBe(0);
    expect(good.stdout).toContain('Installed Vian');
    expect(await readFile(join(bin, 'vian'), 'utf8')).toBe(binary);
    await writeFile(join(release, 'SHA256SUMS'), `${'0'.repeat(64)}  ${asset}\n`);
    const bad = await run();
    expect(bad.code).not.toBe(0);
    expect(bad.stderr).toContain('checksum mismatch');
    expect(await readFile(join(bin, 'vian'), 'utf8')).toBe(binary);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('installer puts Vian source and frozen Bun dependencies beside a small command wrapper', async () => {
  if (process.platform !== 'linux') return;
  const root = await mkdtemp(join(tmpdir(), 'vian-bun-installer-'));
  const release = join(root, 'release');
  const bin = join(root, 'bin');
  const asset = 'vian-source.tar.gz';
  try {
    await mkdir(release);
    const archive = Bun.spawn(['tar', '--exclude=node_modules', '-czf', join(release, asset), 'package.json', 'bun.lock', 'install.sh', 'LICENSE', 'packages'], { cwd: resolve('.') });
    expect(await archive.exited).toBe(0);
    const archiveBytes = await readFile(join(release, asset));
    await writeFile(join(release, 'SHA256SUMS'), `${createHash('sha256').update(archiveBytes).digest('hex')}  ${asset}\n`);
    const env = await isolatedEnv(root);
    const install = async (version: string) => {
      const child = Bun.spawn(['sh', resolve('install.sh'), '--version', version, '--dir', bin, '--base-url', `file://${release}`], { stdout: 'pipe', stderr: 'pipe', env });
      const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
      expect(stdout).not.toContain('Installing the latest Bun');
      return { code, stderr };
    };
    const { code, stderr } = await install('v-test');
    expect(code).toBe(0);
    expect(stderr).not.toContain('error');
    expect((await readFile(join(bin, 'vian'), 'utf8')).length).toBeLessThan(500);
    expect(await readFile(join(bin, '.vian-app', 'current', 'bun.lock'), 'utf8')).toContain('lockfileVersion');
    expect(await readFile(join(bin, '.vian-app', 'current', 'LICENSE'), 'utf8')).toContain('MIT License');
    const command = Bun.spawn([join(bin, 'vian'), '--help'], { stdout: 'pipe', stderr: 'pipe' });
    expect(await command.exited).toBe(0);
    const first = await readlink(join(bin, '.vian-app', 'current'));
    expect((await install('v-test')).code).toBe(0);
    expect(await readlink(join(bin, '.vian-app', 'current'))).toBe(first);
    expect((await install('v-test-next')).code).toBe(0);
    const second = await readlink(join(bin, '.vian-app', 'current'));
    expect(second).not.toBe(first);
    await writeFile(join(release, 'SHA256SUMS'), `${'0'.repeat(64)}  ${asset}\n`);
    expect((await install('v-bad')).code).not.toBe(0);
    expect(await readlink(join(bin, '.vian-app', 'current'))).toBe(second);
    expect(await readFile(join(bin, '.vian-app', 'bun-path'), 'utf8')).toBe(`${await realpath(process.execPath)}\n`);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);

test('installer skips a Bun older than the minimum and uses a newer one from BUN_INSTALL', async () => {
  if (process.platform !== 'linux') return;
  const root = await mkdtemp(join(tmpdir(), 'vian-bun-minimum-'));
  const release = join(root, 'release');
  const bin = join(root, 'bin');
  const asset = 'vian-source.tar.gz';
  try {
    await mkdir(release);
    const archive = Bun.spawn(['tar', '--exclude=node_modules', '-czf', join(release, asset), 'package.json', 'bun.lock', 'install.sh', 'LICENSE', 'packages'], { cwd: resolve('.') });
    expect(await archive.exited).toBe(0);
    await writeFile(join(release, 'SHA256SUMS'), `${createHash('sha256').update(await readFile(join(release, asset))).digest('hex')}  ${asset}\n`);
    const old = join(root, 'old-bun');
    await writeFile(old, '#!/bin/sh\n[ "$1" = "--version" ] && echo 1.0.0\n');
    await chmod(old, 0o755);
    const env = await isolatedEnv(root, old);
    await mkdir(join(env.BUN_INSTALL!, 'bin'), { recursive: true });
    await symlink(process.execPath, join(env.BUN_INSTALL!, 'bin', 'bun'));
    const child = Bun.spawn(['sh', resolve('install.sh'), '--version', 'v-test', '--dir', bin, '--base-url', `file://${release}`], { stdout: 'pipe', stderr: 'pipe', env });
    const [code, stdout] = await Promise.all([child.exited, new Response(child.stdout).text()]);
    expect(code).toBe(0);
    expect(stdout).not.toContain('Installing the latest Bun');
    expect(await readFile(join(bin, '.vian-app', 'bun-path'), 'utf8')).toBe(`${await realpath(process.execPath)}\n`);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);

test('installer minimum Bun matches engines.bun in package.json', async () => {
  const minimum = (await readFile(resolve('install.sh'), 'utf8')).match(/^min_bun=(\S+)$/m)?.[1];
  const engines = JSON.parse(await readFile(resolve('package.json'), 'utf8')).engines?.bun;
  expect(engines).toBe(`>=${minimum}`);
});
