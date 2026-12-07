/**
 * Qué paquete cuenta como ACTIVO en un reporte de clases.
 *
 * Misma regla que el resto de la app (packageStatus.getCurrentPackage y
 * computePackageCounts): un paquete está activo mientras le queden clases
 * según el uso REAL (lecciones completadas/no-show vinculadas, con el peso
 * de 2 slots para clases en campo), no según el is_active guardado, que se
 * sabe desactualizado. Un paquete agotado (usadas >= tamaño) o sin tamaño
 * no es activo, aunque se haya pagado o usado en el periodo.
 *
 * En paquetes compartidos el uso se cuenta SOLO con las clases de este
 * alumno (propias o como asistente); las del otro miembro no cuentan para
 * su reporte. Que el paquete esté activo sí depende del uso total (el saldo
 * es un fondo compartido: si el otro miembro lo agota, se agota para todos).
 */
export function isActivePackage(
  pkg: { package_size?: number | null },
  usedSlots: number,
): boolean {
  const size = pkg.package_size ?? 0;
  return size > 0 && usedSlots < size;
}

/** De todos los paquetes del alumno (propios o compartidos), solo los activos. */
export function selectActiveReportPackages<T extends { id: string; package_size?: number | null }>(
  packages: T[],
  usedByPkg: Map<string, number> | Record<string, number>,
): T[] {
  const used = (id: string) =>
    usedByPkg instanceof Map ? (usedByPkg.get(id) ?? 0) : (usedByPkg[id] ?? 0);
  return (packages ?? []).filter((p) => isActivePackage(p, used(p.id)));
}
