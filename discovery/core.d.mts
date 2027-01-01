type Days = Record<string, string[]>;
export const catalog: { id: string; name: string; hosts: string[]; bundles: string[] }[];
export const origins: string[];
export function identify(tab: {active: boolean; focused: boolean; incognito: boolean; idle: string; url?: string}): string | undefined;
export function observe(days: Days, id: string | undefined, now: Date): Days;
export function readMac(text: string, now: Date): Days;
export function ranking(web: Days, mac: Days, now: Date): { id: string; name: string; days: number }[];
export function packet(id: string, web: Days, mac: Days, now: Date): unknown;
export function emptyState(enabled: boolean, granted: boolean): string;
export function requestAccess(permissions: {
  request(input: { origins: string[] }): Promise<boolean>;
  contains(input: { origins: string[] }): Promise<boolean>;
}): Promise<boolean | undefined>;
export function withStorageLock<T>(work: () => Promise<T>): Promise<T>;
export function stopDiscovery(storage: {
  clear(): Promise<void>;
  set(input: { enabled: boolean }): Promise<void>;
  get(keys: null): Promise<Record<string, unknown>>;
}, erase: boolean): Promise<void>;
