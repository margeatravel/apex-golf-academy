/**
 * Qué paquetes menciona un reporte de clases (6 dic 2026, Santiago).
 *
 * El reporte habla de paquetes ACTIVOS o EXPIRADOS, pero NUNCA de los
 * ARCHIVADOS (is_archived = true). El flag de exclusión es is_archived,
 * no is_active: un paquete cerrado por el coach (is_active = false) pero
 * no archivado sigue siendo historial válido; uno archivado no se menciona.
 *
 * ACTIVO = tamaño > 0 y usadas < tamaño según el uso REAL (lecciones
 * completadas/no-show vinculadas, con el peso de 2 slots para clases en
 * campo). EXPIRADO = no archivado y usadas >= tamaño.
 *
 * En paquetes compartidos el uso se cuenta SOLO con las clases de este
 * alumno (propias o como asistente); las del otro miembro no cuentan para
 * su reporte. Que el paquete esté activo sí depende del uso total (el saldo
 * es un fondo compartido: si el otro miembro lo agota, se agota para todos).
 */
export type ReportPackageState = "active" | "expired";

/** Archivado = el coach lo archivó; el reporte nunca lo menciona. */
export function isArchivedPackage(pkg: { is_archived?: boolean | null }): boolean {
  return pkg.is_archived === true;
}

export function isActivePackage(
  pkg: { package_size?: number | null },
  usedSlots: number,
): boolean {
  const size = pkg.package_size ?? 0;
  return size > 0 && usedSlots < size;
}

/** Estado de un paquete no archivado: activo (le quedan clases) o expirado. */
export function packageState(
  pkg: { package_size?: number | null },
  usedSlots: number,
): ReportPackageState {
  return isActivePackage(pkg, usedSlots) ? "active" : "expired";
}

/** De todos los paquetes del alumno (propios o compartidos), solo los no archivados: activos y expirados. */
export function selectReportPackages<T extends { id: string; is_archived?: boolean | null }>(
  packages: T[],
): T[] {
  return (packages ?? []).filter((p) => !isArchivedPackage(p));
}

/** De los paquetes del alumno, solo los activos (no archivados y con clases). */
export function selectActiveReportPackages<T extends { id: string; package_size?: number | null; is_archived?: boolean | null }>(
  packages: T[],
  usedByPkg: Map<string, number> | Record<string, number>,
): T[] {
  const used = (id: string) =>
    usedByPkg instanceof Map ? (usedByPkg.get(id) ?? 0) : (usedByPkg[id] ?? 0);
  return (packages ?? []).filter((p) => !isArchivedPackage(p) && isActivePackage(p, used(p.id)));
}
