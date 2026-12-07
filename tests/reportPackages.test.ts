import { describe, it, expect } from 'vitest';
import { isActivePackage, isArchivedPackage, packageState, selectActiveReportPackages, selectReportPackages } from '@/lib/reportPackages';

describe('isArchivedPackage', () => {
  it('is archived only with is_archived true', () => {
    expect(isArchivedPackage({ is_archived: true })).toBe(true);
    expect(isArchivedPackage({ is_archived: false })).toBe(false);
    expect(isArchivedPackage({ is_archived: null })).toBe(false);
    expect(isArchivedPackage({})).toBe(false);
  });
});

describe('isActivePackage', () => {
  it('is active while it has remaining lessons', () => {
    expect(isActivePackage({ package_size: 10 }, 0)).toBe(true);
    expect(isActivePackage({ package_size: 10 }, 9)).toBe(true);
  });
  it('is NOT active once used reaches the size (expirado)', () => {
    expect(isActivePackage({ package_size: 10 }, 10)).toBe(false);
    expect(isActivePackage({ package_size: 10 }, 12)).toBe(false);
  });
  it('is NOT active without a size', () => {
    expect(isActivePackage({ package_size: 0 }, 0)).toBe(false);
    expect(isActivePackage({ package_size: null }, 0)).toBe(false);
  });
});

describe('packageState', () => {
  it('labels active vs expired', () => {
    expect(packageState({ package_size: 10 }, 1)).toBe('active');
    expect(packageState({ package_size: 10 }, 10)).toBe('expired');
    expect(packageState({ package_size: 10 }, 12)).toBe('expired');
  });
});

describe('selectReportPackages', () => {
  it('keeps active and expired, never archived (Mauricio: abril, mayo y agosto archivados fuera; solo el compartido dentro)', () => {
    const pkgs = [
      { id: 'apr-a2a69b5f', package_size: 10, is_archived: true },
      { id: 'may-ffb20e31', package_size: 10, is_archived: true },
      { id: 'aug-a99d938a', package_size: 10, is_archived: true },
      { id: 'shared-267c044e', package_size: 10, is_archived: false },
    ];
    expect(selectReportPackages(pkgs).map((p) => p.id)).toEqual(['shared-267c044e']);
  });
  it('an expired package that is NOT archived is included (as history)', () => {
    const pkgs = [{ id: 'old', package_size: 10, is_archived: false }];
    expect(selectReportPackages(pkgs).map((p) => p.id)).toEqual(['old']);
    expect(packageState(pkgs[0], 10)).toBe('expired');
  });
  it('a closed (is_active false) but NOT archived package is still included', () => {
    // El flag de exclusión es is_archived, no is_active.
    const pkgs = [{ id: 'closed', package_size: 10, is_archived: false }];
    expect(selectReportPackages(pkgs).map((p) => p.id)).toEqual(['closed']);
  });
});

describe('selectActiveReportPackages', () => {
  it('keeps only the active one (Mauricio: solo el compartido)', () => {
    const pkgs = [
      { id: 'apr-a2a69b5f', package_size: 10, is_archived: true },
      { id: 'may-ffb20e31', package_size: 10, is_archived: true },
      { id: 'aug-a99d938a', package_size: 10, is_archived: true },
      { id: 'shared-267c044e', package_size: 10, is_archived: false },
    ];
    // Mauricio tomó 10 del de abril, 6 del de mayo, 10 del de agosto y 1 del compartido.
    const used = new Map([['apr-a2a69b5f', 10], ['may-ffb20e31', 6], ['aug-a99d938a', 10], ['shared-267c044e', 1]]);
    expect(selectActiveReportPackages(pkgs, used).map((p) => p.id)).toEqual(['shared-267c044e']);
  });
  it('an expired non-archived package is NOT active, and a package the other shared member exhausted is not active either', () => {
    const pkgs = [
      { id: 'old', package_size: 10, is_archived: false },
      { id: 'shared', package_size: 10 },
    ];
    expect(selectActiveReportPackages(pkgs, { old: 10, shared: 10 })).toEqual([]);
  });
});
