import { humanize } from './status';

/** Audit records store plain data; show it as words rather than code. */
export function describeValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value))
    return value.length ? value.map(describeValue).join(', ') : 'none';
  if (typeof value === 'object')
    return Object.entries(value)
      .map(([key, item]) => `${describeKey(key)} ${describeValue(item)}`)
      .join(', ');
  const text = String(value);
  return /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(text) ? humanize(text) : text;
}
export function describeKey(key: string) {
  return humanize(key.replace(/([a-z0-9])([A-Z])/g, '$1_$2'));
}
