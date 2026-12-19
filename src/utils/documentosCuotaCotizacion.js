/**
 * Documentación por cuota de las cotizaciones de Proyectos: factura,
 * constancia de pago, detracción y documentos adicionales por cuota, con uno
 * o varios archivos por tipo. Vive solo en la cotización: no se copia al
 * proyecto al aprobar ni aparece en Cobros.
 *
 * Espejo de backend/utils/documentosCuotaCotizacion.js.
 */

export const TIPOS_DOCUMENTO_CUOTA = [
  { codigo: 'factura', etiqueta: 'Factura' },
  { codigo: 'constancia_pago', etiqueta: 'Constancia de pago' },
  { codigo: 'detraccion', etiqueta: 'Detracción' },
  { codigo: 'adicional', etiqueta: 'Documento adicional', corta: 'Adicional' }
];

export const etiquetaDocumentoCuota = (codigo) =>
  TIPOS_DOCUMENTO_CUOTA.find(t => t.codigo === codigo)?.etiqueta || codigo;

// Solo las cotizaciones de Proyectos llevan documentación por cuota.
export const admiteDocumentosCuota = (cot) =>
  cot?.tipo_servicio?.categoria_funcional === 'PROYECTOS';

// Cuotas de una versión: las de su plan de pagos o, si se cobra en un solo
// pago, la cuota 1 por el total (misma regla con que se arma el cobro al
// aprobar).
export function cuotasDeVersion(version) {
  const plan = Array.isArray(version?.plan_cuotas) ? version.plan_cuotas : [];
  if (plan.length === 0) {
    return [{ numero_cuota: 1, fecha_vencimiento: null, monto: version?.monto_total ?? null, observacion: 'Pago único', unica: true }];
  }
  return plan.map(c => ({ ...c, numero_cuota: Number(c.numero_cuota) }));
}
