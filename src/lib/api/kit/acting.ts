import { AsyncLocalStorage } from 'node:async_hooks';
import type { Caller } from './types';

const store = new AsyncLocalStorage<Caller>();

/** Run `fn` as the owner who made the key. Only core.ts calls this, after the key was checked. */
export const runAs = <T>(caller: Caller, fn: () => Promise<T>) => store.run(caller, fn);

/**
 * The key's caller while an operation runs, else null.
 * The app's one "who is signed in" function asks this first; every page action then works unchanged under a key.
 */
export const currentCaller = (): Caller | null => store.getStore() ?? null;
