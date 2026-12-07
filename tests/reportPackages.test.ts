import { describe, it, expect } from 'vitest';
import { isActivePackage, selectActiveReportPackages } from '@/lib/reportPackages';

describe('isActivePackage', () => {
  it('is active while it has remaining lessons', () => {
    expect(isActivePackage({ package_size: 10 }, 0)).toBe(true);
    expect(isActivePackage({ package_size: 10 }, 9)).toBe(true);
  });
  it('is NOT active once used reaches the size (agotado)', () => {
    expect(isActivePackage({ package_size: 10 }, 10)).toBe(false);
    expect(isActivePackage({ package_size: 10 }, 12)).toBe(false);
  });
  it('is NOT active without a size', () => {
    expect(isActivePackage({ package_size: 0 }, 0)).toBe(false);
    expect(isActivePackage({ package_size: null }, 0)).toBe(false);
  });
});

describe('selectActiveReportPackages', () => {
  it('keeps only active packages (Mauricio: viejo de agosto agotado fuera, compartido activo dentro)', () => {
    const pkgs = [
      { id: 'old-aug', package_size: 10 },
      { id: 'shared-267c044e', package_size: 10 },
    ];
    // Mauricio tomó 10 del viejo y 1 del compartido (el otro miembro no suma aquí).
    const used = new Map([['old-aug', 10], ['shared-267c044e', 1]]);
    expect(selectActiveReportPackages(pkgs, used).map((p) => p.id)).toEqual(['shared-267c044e']);
  });
  it('a package the other shared member exhausted is not active for this student either', () => {
    const pkgs = [{ id: 'shared', package_size: 10 }];
    expect(selectActiveReportPackages(pkgs, { shared: 10 })).toEqual([]);
  });
});
