import { execFileSync } from 'node:child_process';
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  copyFileSync,
} from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import assert from 'node:assert/strict';

export const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
export const put = (path, data) =>
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
export const sha = (path) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');
const bin = (name, exe) => resolve('node_modules/@knolo', name, 'bin', exe + '.mjs');

export function isolated(home) {
  // No credentials, parent Knolo settings, real user directories or npm configuration.
  const env = { HOME: home, USERPROFILE: home, GROK_HOME: join(home, '.grok') };
  for (const key of [
    'PATH',
    'SystemRoot',
    'ComSpec',
    'WINDIR',
    'PATHEXT',
    'TMPDIR',
    'TMP',
    'TEMP',
  ])
    if (process.env[key]) env[key] = process.env[key];
  const command = (program, ...args) =>
    execFileSync(process.execPath, [program, ...args], {
      cwd: home,
      env,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const box = (...args) => command(bin('box', 'knolo-box'), ...args);
  const cli = (...args) => command(bin('cli', 'knolo'), ...args);
  function build(input = 'data', series) {
    const src = join(home, 'skills');
    mkdirSync(join(home, 'managed'));
    const files = series
      ? ['scope', 'workshops', 'rooms'].map((kind) => series + '-' + kind + '.json')
      : readdirSync(input).sort();
    for (const file of files) {
      if (!/^[a-z]+-(scope|workshops|rooms)\.json$/.test(file))
        throw Error('Unexpected input ' + file);
      const row = read(join(input, file));
      assert.equal(file, row.series + '-' + row.kind + '.json');
      const dir = join(src, basename(file, '.json'));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'SKILL.md'), JSON.stringify(row) + '\n');
    }
    box(
      'init',
      '--config',
      'box.json',
      '--agent',
      'reader',
      '--skills',
      src,
      '--managed-skills',
      join(home, 'managed')
    );
    box('build', '--config', 'box.json');
    box(
      'export',
      '--config',
      'box.json',
      '--scope',
      'skills',
      '--out',
      'exported',
      '--license',
      'Apache-2.0'
    );
    const report = read(join(home, 'exported', 'export-report.json'));
    assert(report.ok && report.images.length === 1 && !report.findings.length);
    const image = join(home, 'exported', 'skills.v5');
    const generated = join(home, '.knolo', 'box');
    const settings = read(join(generated, 'knolo-mcp.json'));
    const mount = settings.mounts.find((x) => x.id === 'skills');
    assert.equal(sha(image), mount.sha256);
    copyFileSync(image, join(home, 'workshops.v5'));
    copyFileSync(mount.policyPath, join(home, 'policy.json'));
    const pin = { sha256: mount.sha256, stateRoot: mount.stateRoot };
    put(join(home, 'pin.json'), pin);
    put(join(home, 'server.json'), {
      agentId: 'reader',
      auditDir: join(home, 'audit'),
      mounts: [
        {
          ...pin,
          id: 'workshops',
          path: join(home, 'workshops.v5'),
          policyPath: join(home, 'policy.json'),
          agents: ['reader'],
          principal: 'box:reader',
        },
      ],
    });
    return pin;
  }
  async function withMcp(callback) {
    const client = new Client({ name: 'workshop-demo', version: '1.0.0' });
    const connection = new StdioClientTransport({
      command: process.execPath,
      args: [bin('mcp', 'knolo-mcp'), '--config', join(home, 'server.json')],
      env,
      cwd: home,
    });
    try {
      await client.connect(connection);
      const call = async (name, args) => {
        const result = await client.callTool({ name, arguments: args });
        assert(!result.isError, JSON.stringify(result.content));
        return result.structuredContent;
      };
      await callback(call);
    } finally {
      await client.close();
    }
  }
  return { build, cli, withMcp };
}
