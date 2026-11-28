import { expect, test } from 'bun:test';
import type { CommandContext } from '@vian/core';
import { serviceCommand } from './service.ts';

test('tests never reach the host systemctl', async () => {
  expect(process.env.VIAN_USER_SERVICE).toBe('off');
  const context = { stdout() {}, stderr() {} } as unknown as CommandContext;
  await expect(serviceCommand('stop', context)).rejects.toThrow('VIAN_USER_SERVICE=off');
});
