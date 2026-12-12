import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { EnvironmentInfo, EnvironmentType } from '../../shared/types';
import { orderEnvironments } from '../utils/sidebar-order';

/**
 * Create/update handlers for the environment dialog, plus sidebar reordering.
 * Create and update resolve `true` only when the change was saved, so the
 * dialog can stay open (with the user's input intact) after a failure.
 */
export function useEnvironmentActions(
  setEnvironments: Dispatch<SetStateAction<EnvironmentInfo[]>>,
  notifyError: (title: string, err: unknown) => void,
) {
  const handleCreateEnvironment = useCallback(async (name: string, type: EnvironmentType, config: Record<string, unknown>, envVars: Record<string, string>): Promise<boolean> => {
    try {
      const env = await window.electronAPI.environment.create({ name, type, config, envVars });
      setEnvironments(prev => [...prev, env]);
      return true;
    } catch (err) {
      console.error('Failed to create environment:', err);
      notifyError('Failed to create environment', err);
      return false;
    }
  }, [setEnvironments, notifyError]);

  const handleUpdateEnvironment = useCallback(async (id: string, name: string, type: EnvironmentType, config: Record<string, unknown>, envVars: Record<string, string>): Promise<boolean> => {
    try {
      await window.electronAPI.environment.update(id, { name, type, config, envVars });
      setEnvironments(prev => prev.map(env =>
        env.id === id ? { ...env, name, type, config, envVars } : env,
      ));
      return true;
    } catch (err) {
      console.error('Failed to update environment:', err);
      notifyError('Failed to update environment', err);
      return false;
    }
  }, [setEnvironments, notifyError]);

  /**
   * Shows the new sidebar order at once, then saves it. If saving fails the
   * list is reloaded from disk so the sidebar matches what will be restored.
   */
  const handleReorderEnvironments = useCallback(async (orderedIds: string[]): Promise<void> => {
    setEnvironments(prev => orderEnvironments(prev, orderedIds));
    try {
      await window.electronAPI.environment.reorder(orderedIds);
    } catch (err) {
      console.error('Failed to reorder environments:', err);
      notifyError('Failed to reorder environments', err);
      try {
        setEnvironments(await window.electronAPI.environment.list());
      } catch {
        // Keep the order on screen; the next launch reads the saved one.
      }
    }
  }, [setEnvironments, notifyError]);

  return { handleCreateEnvironment, handleUpdateEnvironment, handleReorderEnvironments };
}
