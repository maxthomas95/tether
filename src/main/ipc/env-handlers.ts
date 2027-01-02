import { createTrustedIpc } from './trusted-ipc';
import { IPC } from '../../shared/constants';
import type { CreateEnvironmentOptions, EnvironmentInfo } from '../../shared/types';
import { sessionManager } from '../session/session-manager';
import * as envRepo from '../db/environment-repo';
import { createLogger } from '../logger';
import { clearRemoteAuthFailure } from '../usage/remote-auth-state';
import { remoteProbeChannels } from '../usage/remote-probe-channels';
import { remoteShells } from '../remote-files/remote-shell';
import { checkEnvironmentHealth } from '../env-health/health-service';
import { getAlwaysOnService } from './always-on-handlers';
import { encryptConfigPassword, decryptConfigPassword, type HandlerContext } from './helpers';

const log = createLogger('ipc:env');

export function registerEnvHandlers(_ctx: HandlerContext): void {
  const ipc = createTrustedIpc(_ctx.mainWindow);
  ipc.handle(IPC.ENV_LIST, async () => {
    const envs = envRepo.listEnvironments();
    const sessions = sessionManager.listSessions();
    return envs.map((env): EnvironmentInfo => ({
      id: env.id,
      name: env.name,
      type: env.type as EnvironmentInfo['type'],
      config: decryptConfigPassword(JSON.parse(env.config)),
      envVars: JSON.parse(env.env_vars || '{}'),
      color: env.color,
      sessionCount: sessions.filter(s => {
        if (s.environmentId === env.id) return true;
        if (env.type === 'local' && !s.environmentId) return true;
        return false;
      }).length,
    }));
  });

  ipc.handle(IPC.ENV_CREATE, async (_event, opts: CreateEnvironmentOptions) => {
    log.info('Creating environment', { name: opts.name, type: opts.type });
    const env = envRepo.createEnvironment({
      name: opts.name,
      type: opts.type,
      config: encryptConfigPassword(opts.config),
      envVars: opts.envVars,
      color: opts.color,
    });
    return {
      id: env.id,
      name: env.name,
      type: env.type,
      config: decryptConfigPassword(JSON.parse(env.config)),
      envVars: JSON.parse(env.env_vars || '{}'),
      color: env.color,
      sessionCount: 0,
    } as EnvironmentInfo;
  });

  ipc.handle(IPC.ENV_UPDATE, async (_event, id: string, opts: Partial<CreateEnvironmentOptions>) => {
    envRepo.updateEnvironment(id, {
      name: opts.name,
      type: opts.type,
      config: encryptConfigPassword(opts.config),
      envVars: opts.envVars,
      color: opts.color,
    });
    // New credentials deserve a fresh attempt by the background readers.
    clearRemoteAuthFailure(id);
    remoteProbeChannels.forget(id);
    remoteShells.forget(id);
  });

  ipc.handle(IPC.ENV_REORDER, async (_event, orderedIds: unknown) => {
    if (!Array.isArray(orderedIds) || !orderedIds.every(id => typeof id === 'string')) {
      throw new TypeError('Environment order must be a list of environment ids');
    }
    envRepo.reorderEnvironments(orderedIds);
  });

  ipc.handle(IPC.ENV_DELETE, async (_event, id: string) => {
    log.info('Deleting environment', { id });
    getAlwaysOnService()?.removeForEnvironment(id);
    envRepo.deleteEnvironment(id);
    clearRemoteAuthFailure(id);
    remoteProbeChannels.forget(id);
    remoteShells.forget(id);
  });

  ipc.handle(IPC.ENV_HEALTH_CHECK, async (_event, id: unknown, workspace?: unknown) => {
    if (typeof id !== 'string' || !id.trim()) {
      throw new TypeError('Environment id is required');
    }
    if (workspace !== undefined && typeof workspace !== 'string') {
      throw new TypeError('Workspace name must be a string');
    }
    return checkEnvironmentHealth(id, workspace);
  });
}
