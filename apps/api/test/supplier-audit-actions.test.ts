import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPLIER_AUDIT_PERSONAL_KEYS } from '@ota/domain';
import { describe, expect, it } from 'vitest';

/**
 * PII Tier 3 (T5a): supplier erasure strips personal keys from the audit rows
 * about a supplier and the rows a worker wrote, by action. An action written
 * here and missing from the domain's list would keep whatever it holds, so
 * every audit action these modules write must be classified there.
 */
const MODULES = ['suppliers', 'worker', 'dispatch', 'jobs', 'worker-messages'];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

function auditActions(): Map<string, string> {
  const found = new Map<string, string>();
  for (const module of MODULES) {
    for (const file of sources(join(__dirname, '..', 'src', module))) {
      for (const match of readFileSync(file, 'utf8').matchAll(
        /action: '([a-z_]+\.[a-z_.]+)'/g,
      )) {
        found.set(match[1]!, file);
      }
    }
  }
  return found;
}

describe('supplier erasure audit classification', () => {
  it('finds the audit actions the supplier modules write', () => {
    expect(auditActions().size).toBeGreaterThan(20);
  });

  it('classifies every audit action written about a supplier or by a worker', () => {
    const missing = [...auditActions().keys()].filter(
      (action) => !(action in SUPPLIER_AUDIT_PERSONAL_KEYS),
    );
    expect(missing).toEqual([]);
  });
});
